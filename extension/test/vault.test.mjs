import test from "node:test";
import assert from "node:assert/strict";
import {
  keccak256,
  parseTransaction,
  recoverMessageAddress,
  toHex,
} from "viem";
import { VaultEngine } from "../src/vault-engine.mjs";
import { seal, unseal } from "../src/core/vault.mjs";
import { CHAIN_HEX, CHAIN_ID } from "../src/config.mjs";
import { generateOutput } from "../src/core/stealth.mjs";
// Public BIP-39 fixture, never use this phrase for funds.
export const MNEMONIC =
  "test test test test test test test test test test test junk";
const PASSWORD = "fixture password only";
const DEST = "0x0000000000000000000000000000000000001234";
function harness() {
  let envelope,
    nonce = "0x0",
    sendError = false,
    clock = 1000;
  const calls = [];
  let engine;
  const rpc = async (method, params = []) => {
    calls.push({ method, params });
    switch (method) {
      case "eth_chainId":
        return CHAIN_HEX;
      case "eth_getBalance":
        return "0xde0b6b3a7640000";
      case "eth_call":
        return "0x";
      case "eth_estimateGas":
        return "0x5208";
      case "eth_gasPrice":
        return "0x3b9aca00";
      case "eth_getTransactionCount":
        return nonce;
      case "eth_sendRawTransaction": {
        assert.ok(envelope);
        const journal = await unseal(envelope, PASSWORD);
        assert.equal(journal.history[0].state, "submitting");
        assert.equal(journal.history[0].hash, keccak256(params[0]));
        if (sendError)
          throw sendError === true ? Error("Connection lost") : sendError;
        return keccak256(params[0]);
      }
      case "eth_getTransactionReceipt":
        return null;
      default:
        throw Error("Unexpected RPC method " + method);
    }
  };
  engine = new VaultEngine({
    rpc,
    persist: async (e) => {
      envelope = structuredClone(e);
    },
    clock: () => clock,
  });
  return {
    engine,
    calls,
    get envelope() {
      return envelope;
    },
    set nonce(v) {
      nonce = v;
    },
    set sendError(v) {
      sendError = v;
    },
    set clock(v) {
      clock = v;
    },
  };
}
const input = { to: DEST, value: "0x1", chainId: CHAIN_HEX };
test("failed storage rolls back generated and imported receiving envelopes", async () => {
  const h = harness();
  await h.engine.create(PASSWORD, MNEMONIC);
  h.engine.persist = async () => {
    throw Error("Storage unavailable");
  };
  await assert.rejects(h.engine.generate(), /Storage unavailable/);
  assert.equal(h.engine.summary().outputs.length, 0);
  const payment = generateOutput(h.engine.summary().meta);
  await assert.rejects(
    h.engine.importEnvelope(payment.envelope),
    /Storage unavailable/,
  );
  assert.equal(h.engine.summary().outputs.length, 0);
  assert.equal((await unseal(h.envelope, PASSWORD)).outputs.length, 0);
  h.engine.lock();
});
test("a structured already-known reply remains unknown and cannot trigger a second broadcast", async () => {
  const h = harness();
  await h.engine.create(PASSWORD, MNEMONIC);
  h.sendError = Object.assign(Error("already known"), {
    rejected: true,
    code: -32000,
  });
  const q = await h.engine.prepareFunding(input);
  await assert.rejects(h.engine.approve(q.id), /outcome unknown/);
  const second = await h.engine.prepareFunding(input);
  await assert.rejects(h.engine.approve(second.id), /reconciliation/);
  assert.equal(
    h.calls.filter((c) => c.method === "eth_sendRawTransaction").length,
    1,
  );
  h.engine.lock();
});
test("encrypted persistence restores the same funding and stealth identity, with owned envelopes", async () => {
  const h = harness(),
    e = h.engine;
  const original = await e.create(PASSWORD, MNEMONIC);
  assert.equal(original.address, "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
  const output = await e.generate();
  const backup = h.envelope;
  assert.ok(!JSON.stringify(backup).includes(MNEMONIC));
  assert.deepEqual(Object.keys(backup).sort(), [
    "cipher",
    "ciphertext",
    "iterations",
    "iv",
    "kdf",
    "salt",
    "schema",
  ]);
  e.lock();
  assert.throws(() => e.summary(), /Unlock/);
  await assert.rejects(
    e.unlock(backup, "incorrect password"),
    /could not be unlocked/,
  );
  const restored = await e.unlock(backup, PASSWORD);
  assert.equal(restored.meta, original.meta);
  assert.equal(restored.outputs[0].address, output.address);
  assert.equal(await e.reveal(PASSWORD, backup), MNEMONIC);
  e.lock();
});
test("failed encrypted persistence locks a new wallet", async () => {
  const e = new VaultEngine({
    persist: async () => {
      throw Error("Disk full");
    },
  });
  await assert.rejects(e.create(PASSWORD, MNEMONIC), /Disk full/);
  assert.ok(e.locked());
});
test("approval signs the reviewed transaction and journals before one broadcast", async () => {
  const h = harness();
  await h.engine.create(PASSWORD, MNEMONIC);
  const q = await h.engine.prepareFunding(input);
  assert.equal(
    h.calls.filter((c) => c.method === "eth_sendRawTransaction").length,
    0,
  );
  const hash = await h.engine.approve(q.id);
  const tx = parseTransaction(
    h.calls.find((c) => c.method === "eth_sendRawTransaction").params[0],
  );
  assert.equal(tx.to, DEST);
  assert.equal(tx.value, 1n);
  assert.equal(tx.chainId, CHAIN_ID);
  assert.equal(tx.gas, BigInt(q.gas));
  assert.equal(h.engine.summary().history[0].hash, hash);
  assert.equal(h.engine.summary().history[0].state, "submitted");
  await assert.rejects(h.engine.approve(q.id), /expired/);
  h.engine.lock();
});
test("nonce changes and expired reviews prevent any broadcast", async () => {
  const h = harness();
  await h.engine.create(PASSWORD, MNEMONIC);
  let q = await h.engine.prepareFunding(input);
  h.nonce = "0x1";
  await assert.rejects(h.engine.approve(q.id), /Nonce changed/);
  q = await h.engine.prepareFunding(input);
  h.clock = 200000;
  await assert.rejects(h.engine.approve(q.id), /expired/);
  assert.equal(
    h.calls.filter((c) => c.method === "eth_sendRawTransaction").length,
    0,
  );
  h.engine.lock();
});
test("unknown submissions survive encrypted recovery and block automatic retries", async () => {
  const h = harness();
  await h.engine.create(PASSWORD, MNEMONIC);
  h.sendError = true;
  const q = await h.engine.prepareFunding(input);
  await assert.rejects(h.engine.approve(q.id), /outcome unknown/);
  assert.equal(h.engine.summary().history[0].state, "unknown");
  const backup = h.envelope;
  h.engine.lock();
  await h.engine.unlock(backup, PASSWORD);
  const next = await h.engine.prepareFunding(input);
  await assert.rejects(h.engine.approve(next.id), /reconciliation/);
  assert.equal(
    h.calls.filter((c) => c.method === "eth_sendRawTransaction").length,
    1,
  );
  h.engine.lock();
});
test("message approval uses the conventional funding account and rejects other chains", async () => {
  const h = harness();
  await h.engine.create(PASSWORD, MNEMONIC);
  const address = h.engine.summary().address;
  const message = toHex("GHOST fixture login");
  const q = h.engine.prepareMessage(
    "personal_sign",
    [message, address],
    "https://example.com",
  );
  const signature = await h.engine.approve(q.id);
  assert.equal(
    await recoverMessageAddress({ message: { raw: message }, signature }),
    address,
  );
  assert.throws(
    () =>
      h.engine.prepareMessage(
        "eth_signTypedData_v4",
        [
          address,
          {
            domain: { chainId: 1 },
            types: { Mail: [{ name: "text", type: "string" }] },
            primaryType: "Mail",
            message: { text: "hello" },
          },
        ],
        "https://example.com",
      ),
    /different chain/,
  );
  h.engine.lock();
});
test("malformed authenticated journals and foreign envelopes are rejected", async () => {
  const h = harness();
  await h.engine.create(PASSWORD, MNEMONIC);
  const backup = await unseal(h.envelope, PASSWORD);
  backup.history = [{ hash: "not a hash" }];
  await assert.rejects(
    h.engine.unlock(await seal(backup, PASSWORD), PASSWORD),
    /transaction journal/,
  );
  await assert.rejects(
    h.engine.importEnvelope({ schema: "wrong" }),
    /does not belong/,
  );
  h.engine.lock();
});

test("encrypted backups retain their network and reject a different chain before account recovery", async () => {
  const first = harness();
  await first.engine.create(PASSWORD, MNEMONIC);
  const payload = await unseal(first.envelope, PASSWORD);
  assert.equal(payload.chainId, 705632405);
  payload.chainId = 1;
  await assert.rejects(
    first.engine.load(payload, PASSWORD),
    /different wallet network/,
  );
  first.engine.lock();
});
