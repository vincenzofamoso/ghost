import test from "node:test";
import assert from "node:assert/strict";
import { VaultEngine } from "../src/vault-engine.mjs";
import { unseal } from "../src/core/vault.mjs";
import { FACTORY } from "../src/core/account.mjs";
import { RpcError } from "../src/core/network.mjs";
import { CHAIN_HEX } from "../src/config.mjs";
const factory =
  "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
const mnemonic = "test test test test test test test test test test test junk",
  password = "stealth fixture password";
function harness(ignoreProof = false) {
  let vault,
    proofCalls = 0,
    broadcasts = 0;
  const e = new VaultEngine({
    persist: async (v) => {
      vault = v;
    },
    rpc: async (method, params = []) => {
      if (method === "eth_chainId") return CHAIN_HEX;
      if (method === "eth_getBalance") return "0xde0b6b3a7640000";
      if (method === "eth_getTransactionCount") return "0x0";
      if (method === "eth_getCode")
        return params[0] === FACTORY ? factory : "0x";
      if (method === "eth_call") {
        const p = await unseal(vault, password);
        assert.equal(p.signatures, 1);
        assert.equal(p.history[0].state, "submitting");
        assert.match(p.history[0].hash, /^0x[0-9a-f]{64}$/);
        if (++proofCalls % 2 === 1 && !ignoreProof)
          throw new RpcError("EIP-8141 proof frame failed", -32603);
        return "0x";
      }
      if (method === "eth_estimateGas") return "0x11d350";
      if (method === "eth_sendRawTransaction") {
        broadcasts++;
        return e.payload.history[0].hash;
      }
      throw Error("Unexpected RPC " + method);
    },
  });
  return {
    e,
    get vault() {
      return vault;
    },
    get calls() {
      return proofCalls;
    },
    get broadcasts() {
      return broadcasts;
    },
  };
}
const request = (address) => ({
  address,
  destination: "0x0000000000000000000000000000000000001234",
  amount: "1000000000000",
  maxFee: "2000000000000000",
});
for (const mode of [1, 2])
  test(`mode ${mode} signs only after approval and journals before any signed RPC preflight`, async () => {
    const h = harness(),
      e = h.e;
    await e.create(password, mnemonic, mode);
    const { address } = await e.generate();
    const q = await e.prepareStealth(request(address));
    assert.equal(q.kind, "stealth");
    assert.equal(q.frameCount, mode === 1 ? 4 : 5);
    assert.deepEqual(
      q.frameSteps.map((s) => s.kind),
      mode === 1
        ? ["proof", "create", "verify", "execute"]
        : ["proof", "proof", "create", "verify", "execute"],
    );
    assert.equal(q.signed, undefined);
    assert.equal(q.plan, undefined);
    assert.equal(q.hash, undefined);
    assert.equal((await unseal(h.vault, password)).signatures, 0);
    assert.equal(h.calls, 0);
    e.cancel(q.id);
    await assert.rejects(e.approve(q.id), /expired/);
    assert.equal((await unseal(h.vault, password)).signatures, 0);
    const approved = await e.prepareStealth(request(address));
    const hash = await e.approve(approved.id);
    assert.match(hash, /^0x[0-9a-f]{64}$/);
    assert.equal(h.calls, 2);
    assert.equal(h.broadcasts, 1);
    assert.equal((await unseal(h.vault, password)).signatures, 1);
    assert.deepEqual(e.summary().history[0].frameSteps, approved.frameSteps);
    e.lock();
  });
test("failed approved preflight retains the hash and cannot cause an automatic retry", async () => {
  const h = harness(true),
    e = h.e;
  await e.create(password, mnemonic);
  const { address } = await e.generate();
  const q = await e.prepareStealth(request(address));
  await assert.rejects(e.approve(q.id), /outcome unknown/);
  assert.equal(e.summary().history[0].state, "unknown");
  assert.equal(h.broadcasts, 0);
  const next = await e.prepareStealth(request(address));
  await assert.rejects(e.approve(next.id), /reconciliation/);
  assert.equal((await unseal(h.vault, password)).signatures, 1);
  e.lock();
});
