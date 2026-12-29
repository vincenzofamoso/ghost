import test from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, keccak256, pad, toHex } from "viem";
import { VaultEngine } from "../src/vault-engine.mjs";
import { unseal } from "../src/core/vault.mjs";
import { generateOutput, EXPERIMENTAL_SCHEME } from "../src/core/stealth.mjs";
import { ANNOUNCER } from "../src/core/network.mjs";
import { CHAIN_HEX } from "../src/config.mjs";

const mnemonic = "test test test test test test test test test test test junk",
  password = "discovery fixture password",
  topic = keccak256(
    new TextEncoder().encode(
      "Announcement(uint256,address,address,bytes,bytes)",
    ),
  );

function announcement(envelope, block) {
  return {
    address: ANNOUNCER,
    blockNumber: toHex(block),
    topics: [
      topic,
      toHex(EXPERIMENTAL_SCHEME, { size: 32 }),
      pad(envelope.stealthAddress.toLowerCase()),
      pad("0x0000000000000000000000000000000000000abc"),
    ],
    data: encodeAbiParameters(
      [{ type: "bytes" }, { type: "bytes" }],
      [envelope.ephemeralPubKey, envelope.metadata],
    ),
  };
}

function chain(head) {
  const state = { head, logs: [], ranges: [], vault: null };
  state.engine = new VaultEngine({
    persist: async (v) => {
      state.vault = v;
    },
    rpc: async (method, params = []) => {
      if (method === "eth_chainId") return CHAIN_HEX;
      if (method === "eth_blockNumber") return toHex(state.head);
      if (method === "eth_getLogs") {
        const from = Number(BigInt(params[0].fromBlock)),
          to = Number(BigInt(params[0].toBlock));
        assert.ok(
          to - from + 1 <= 2048,
          "each query stays within 2,048 blocks",
        );
        state.ranges.push([from, to]);
        return state.logs.filter((l) => {
          const b = Number(BigInt(l.blockNumber));
          return b >= from && b <= to;
        });
      }
      throw Error("Unexpected RPC " + method);
    },
  });
  return state;
}

const contiguous = (ranges, start, end) => {
  let next = start;
  for (const [a, b] of ranges) {
    assert.equal(a, next, "ranges continue without gaps or overlap");
    next = b + 1;
  }
  assert.equal(next - 1, end);
};

test("discovery finds a payment announced long before the latest 2,048 blocks", async () => {
  const c = chain(10_000);
  await c.engine.create(password, mnemonic, 1);
  const o = generateOutput(c.engine.owner.meta);
  c.logs.push(announcement(o.envelope, 500));
  const r = await c.engine.scan();
  assert.equal(r.found, 1);
  assert.equal(r.done, true);
  assert.equal(r.to, "10000");
  contiguous(c.ranges, 0, 10_000);
  assert.equal(
    c.engine.payload.outputs[0].stealthAddress,
    o.envelope.stealthAddress,
  );
  assert.equal((await unseal(c.vault, password)).scanCursor, "10000");
});

test("later scans resume after the saved cursor and never rescan", async () => {
  const c = chain(10_000);
  await c.engine.create(password, mnemonic, 1);
  await c.engine.scan();
  c.ranges.length = 0;
  c.head = 10_005;
  const o = generateOutput(c.engine.owner.meta);
  c.logs.push(announcement(o.envelope, 10_003));
  const r = await c.engine.scan();
  assert.deepEqual(c.ranges, [[10_001, 10_005]]);
  assert.equal(r.found, 1);
  assert.equal(r.from, "10001");
  c.ranges.length = 0;
  const again = await c.engine.scan();
  assert.deepEqual(c.ranges, []);
  assert.equal(again.found, 0);
  assert.equal(again.done, true);
});

test("long histories are scanned in bounded calls until done", async () => {
  const c = chain(100_000);
  await c.engine.create(password, mnemonic, 1);
  const o = generateOutput(c.engine.owner.meta);
  c.logs.push(announcement(o.envelope, 99_000));
  let r,
    calls = 0,
    found = 0;
  do {
    r = await c.engine.scan();
    found += r.found;
    calls++;
    assert.ok(calls < 10);
  } while (!r.done);
  assert.equal(calls, 3);
  assert.equal(found, 1);
  contiguous(c.ranges, 0, 100_000);
});

test("a newly generated wallet starts discovery at its creation block", async () => {
  const c = chain(50_000);
  await c.engine.create(password, null, 1);
  assert.equal(c.engine.summary().scannedTo, "50000");
  c.head = 50_010;
  await c.engine.scan();
  assert.deepEqual(c.ranges, [[50_001, 50_010]]);
});

test("the saved cursor survives a restore and a malformed cursor is rejected", async () => {
  const c = chain(3_000);
  await c.engine.create(password, mnemonic, 1);
  await c.engine.scan();
  const payload = await unseal(c.vault, password);
  const restored = chain(3_000);
  await restored.engine.load(structuredClone(payload), password);
  await restored.engine.scan();
  assert.deepEqual(restored.ranges, []);
  await assert.rejects(
    chain(3_000).engine.load(
      { ...structuredClone(payload), scanCursor: "-1" },
      password,
    ),
    /malformed wallet backup/,
  );
});

test("chunks are fetched concurrently, at most six at a time", async () => {
  const c = chain(60_000);
  await c.engine.create(password, mnemonic, 1);
  const base = c.engine.rpc;
  let live = 0,
    peak = 0;
  c.engine.rpc = async (m, p) => {
    if (m !== "eth_getLogs") return base(m, p);
    live++;
    peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, 5));
    live--;
    return base(m, p);
  };
  let r;
  do r = await c.engine.scan();
  while (!r.done);
  assert.equal(peak, 6);
  contiguous(c.ranges, 0, 60_000);
});

test("a failed chunk keeps earlier progress and the next scan retries from it", async () => {
  const c = chain(30_000);
  await c.engine.create(password, mnemonic, 1);
  const o = generateOutput(c.engine.owner.meta);
  c.logs.push(
    announcement(o.envelope, 1_000),
    announcement(generateOutput(c.engine.owner.meta).envelope, 20_000),
  );
  const base = c.engine.rpc;
  let failFrom = 8192;
  c.engine.rpc = async (m, p) => {
    if (m === "eth_getLogs" && Number(BigInt(p[0].fromBlock)) === failFrom)
      throw Error("RPC timeout");
    return base(m, p);
  };
  const first = await c.engine.scan();
  assert.equal(first.done, false);
  assert.equal(first.to, "8191");
  assert.equal(first.found, 1);
  assert.equal(c.engine.summary().scannedTo, "8191");
  await assert.rejects(c.engine.scan(), /RPC timeout/);
  assert.equal(c.engine.summary().scannedTo, "8191");
  failFrom = -1;
  const second = await c.engine.scan();
  assert.equal(second.from, "8192");
  assert.equal(second.done, true);
  assert.equal(second.found, 1);
});
