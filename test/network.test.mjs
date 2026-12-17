import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sendFunding,
  assertDevnet,
  rpcClient,
  simulate,
  CHAIN_HEX,
} from "../src/network.mjs";
import { makePlan } from "../src/frames.mjs";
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
