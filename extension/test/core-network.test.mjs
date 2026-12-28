import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sendFunding,
  assertDevnet,
  rpcClient,
  simulate,
  preflight,
  RpcError,
  hasNativeTransfer,
  inspectSpend,
  CHAIN_HEX,
} from "../src/core/network.mjs";
import { makePlan } from "../src/core/frames.mjs";
const a = "0x" + "11".repeat(20),
  b = "0x" + "22".repeat(20);
test("mainnet funding is refused before any wallet send", async () => {
  const calls = [],
    p = {
      request: async (x) => {
        calls.push(x);
        return "0x1";
      },
    };
  await assert.rejects(sendFunding(p, { from: a, to: b, value: 1n }), /Switch/);
  assert.equal(
    calls.some((x) => x.method === "eth_sendTransaction"),
    false,
  );
  await assert.rejects(assertDevnet(async () => "0x1"));
});
test("included no-op frames cannot count as a payment; real Hegotá receipt binds the transfer", async () => {
  const { readFile } = await import("node:fs/promises");
  const receipt = JSON.parse(await readFile(new URL("fixtures/ghost-roundtrip-receipt.json", import.meta.url)));
  const attempt = { hash: receipt.transactionHash, sender: receipt.from, destination: "0xBF2710F0e2C0940F55853765Bb0AD244c6c79811",
    amount: 100000000000000n, frameCount: 4, runtime: "0x6000" };
  assert.equal(hasNativeTransfer(receipt, attempt), true);
  for (const patch of [{ sender: b }, { destination: b }, { amount: 1n }])
    assert.equal(hasNativeTransfer(receipt, { ...attempt, ...patch }), false);
  const noop = structuredClone(receipt);
  noop.frameReceipts.at(-1).logs = [];
  assert.equal(hasNativeTransfer(noop, attempt), false);
  const rpc = (r, code = "0x6000") => async (method, params) => {
    if (method === "eth_chainId") return CHAIN_HEX;
    if (method === "eth_getTransactionReceipt") return r;
    if (method === "eth_getCode") return code;
    assert.equal(method, "eth_getBalance");
    assert.ok([receipt.blockNumber, "0x5795"].includes(params[1]));
    return "0x10";
  };
  assert.equal((await inspectSpend(rpc(receipt), attempt)).result.paymentVerified, true);
  const failed = (await inspectSpend(rpc(noop), attempt)).result;
  assert.equal(failed.paymentVerified, false);
  assert.match(failed.text, /not verified/);
  assert.equal((await inspectSpend(rpc(receipt, "0x6001"), attempt)).result.paymentVerified, false);
});
test("funding rechecks wallet network and never retries a rejected submission", async () => {
  let sends = 0;
  const p = {
    request: async ({ method }) => {
      if (method === "eth_chainId") return CHAIN_HEX;
      if (method === "eth_accounts") return [a];
      if (method === "eth_call") return "0x";
      if (method === "eth_estimateGas") return "0x5208";
      if (method === "eth_sendTransaction") {
        sends++;
        throw Object.assign(Error("declined"), { code: 4001 });
      }
    },
  };
  await assert.rejects(
    sendFunding(p, { from: a, to: b, value: 1n }),
    /declined/,
  );
  assert.equal(sends, 1);
});
test("network changes during preflight invalidate wallet sends", async () => {
  let checks = 0,
    sends = 0;
  const p = {
    request: async ({ method }) => {
      if (method === "eth_chainId") return ++checks === 1 ? CHAIN_HEX : "0x1";
      if (method === "eth_accounts") return [a];
      if (method === "eth_call") return "0x";
      if (method === "eth_estimateGas") return "0x5208";
      if (method === "eth_sendTransaction") sends++;
    },
  };
  await assert.rejects(
    sendFunding(p, { from: a, to: b, value: 1n }),
    /network changed/,
  );
  assert.equal(sends, 0);
});
test("structured RPC rejections differ from uncertain transport outcomes", async () => {
  const rejected = rpcClient(
    "https://rpc.invalid",
    async () =>
      new Response(
        JSON.stringify({
          error: { code: -32000, message: "verify gas exceeded" },
        }),
      ),
  );
  await assert.rejects(
    rejected("eth_sendRawTransaction", ["redacted-test"]),
    (e) => e.rejected && e.code === -32000,
  );
  const transport = rpcClient("https://rpc.invalid", async () => {
    throw Error("network unavailable");
  });
  await assert.rejects(
    transport("eth_sendRawTransaction", []),
    (e) => !e.rejected,
  );
});

const simulationPlan = makePlan({
  address: a, claimKey: "0x" + "33".repeat(32), mode: 1,
  salt: "0x" + "44".repeat(32), initCode: "0x6000",
}, { destination: b, amount: 1n });
const simulationRpc = (result) => async (method) => {
  if (method === "eth_chainId") return CHAIN_HEX;
  assert.equal(method, "eth_simulateV1");
  return result;
};
const simulationResult = (frames) => [{ calls: [{ frameReceipts: frames }] }];
test("simulation requires evidence for every planned frame and does not claim inclusion", async () => {
  const frames = simulationPlan.frames.map(() => ({ status: "0x1", gasUsed: "0x10" }));
  const full = await simulate(simulationRpc(simulationResult(frames)), simulationPlan);
  assert.equal(full.state, "simulated");
  assert.match(full.text, /No transaction was submitted/);
  assert.match(full.text, /inclusion is not established/);
  for (const partial of [frames.slice(1), [...frames, frames[0]]]) {
    const result = await simulate(simulationRpc(simulationResult(partial)), simulationPlan);
    assert.equal(result.state, "unknown");
    assert.match(result.text, /count does not match/);
  }
  for (const status of ["0x0", "0x2", "0x99", undefined, null]) {
    const altered = frames.map((f, i) => i === 2 ? (status === null ? null : { ...f, status }) : f);
    const result = await simulate(simulationRpc(simulationResult(altered)), simulationPlan);
    assert.equal(result.state, ["0x0", "0x2"].includes(status) ? "failed" : "unknown");
  }
});
test("simulation refuses missing, extra or unrecognized response blocks and calls", async () => {
  const complete = simulationResult(simulationPlan.frames.map(() => ({ status: "0x1" })));
  for (const result of [null, [], {}, [...complete, ...complete], [{ calls: [] }], [{ calls: [...complete[0].calls, ...complete[0].calls] }]]) {
    await assert.rejects(simulate(simulationRpc(result), simulationPlan), /recognizable simulation/);
  }
  await assert.rejects(simulate(simulationRpc([{ calls: [{}] }]), simulationPlan), /no frame-level/);
  await assert.rejects(simulate(simulationRpc([{ calls: [{ error: { code: -32000, message: "prefix rejected" } }] }]), simulationPlan), /prefix rejected/);
});
test("Reth preflight requires a rejected corrupt proof, a full call and a bounded estimate", async () => {
  const calls = [];
  const rpc = async (method, params) => {
    calls.push({ method, params });
    if (method === "eth_chainId") return CHAIN_HEX;
    const tx = params[0];
    assert.equal(tx.sender, undefined);
    assert.equal(tx.blobVersionedHashes, undefined);
    assert.equal(tx.nonceKeys, undefined);
    assert.ok(tx.frames.every((f) => f.executionGas && f.stateGas && !f.gasLimit));
    assert.equal(params.length, 2); // No virtual balances/state overrides.
    if (calls.filter((q) => q.method === "eth_call").length === 1)
      throw new RpcError("EIP-8141 proof frame failed", -32603);
    return method === "eth_call" ? "0x" : "0x11d350";
  };
  const result = await preflight(rpc, simulationPlan);
  assert.equal(result.state, "preflight");
  assert.equal(result.gasEstimate, "0x11d350");
  assert.match(result.text, /not a frame receipt or inclusion/);
  assert.deepEqual(calls.map((q) => q.method), ["eth_chainId", "eth_call", "eth_call", "eth_estimateGas"]);
  assert.notEqual(calls[1].params[0].frames[0].data, calls[2].params[0].frames[0].data);
});
test("preflight fails closed when a client ignores proofs or returns malformed evidence", async () => {
  await assert.rejects(preflight(async (method) => method === "eth_chainId" ? CHAIN_HEX : "0x", simulationPlan), /invalid proof/);
  for (const estimate of [undefined, null, "0x0", "0x2000000000", {}, "0xgarbage"]) {
    let calls = 0;
    await assert.rejects(preflight(async (method) => {
      if (method === "eth_chainId") return CHAIN_HEX;
      if (method === "eth_call") {
        if (++calls === 1) throw new RpcError("EIP-8141 proof frame failed", -32603);
        return "0x";
      }
      return estimate;
    }, simulationPlan), /gas estimate/);
  }
  await assert.rejects(preflight(async (method) => {
    if (method === "eth_chainId") return CHAIN_HEX;
    throw Error("connection lost");
  }, simulationPlan), /connection lost/);
});
test("structured HTTP 500 validation errors remain recognizable while HTML errors are uncertain", async () => {
  const rpc = rpcClient("https://rpc.invalid", async () => new Response(JSON.stringify({
    error: { code: -32603, message: "EIP-8141 proof frame failed" },
  }), { status: 500 }));
  await assert.rejects(rpc("eth_call", []), (e) => e.rejected && e.code === -32603);
  const unavailable = rpcClient("https://rpc.invalid", async () => new Response("bad gateway", { status: 502 }));
  await assert.rejects(unavailable("eth_call", []), (e) => !e.rejected && /502/.test(e.message));
});
