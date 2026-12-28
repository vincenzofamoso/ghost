import test from "node:test";
import assert from "node:assert/strict";
import { keccak256 } from "viem";
import { RailgunController } from "../src/railgun-controller.mjs";
const addr = (n) => "0x" + String(n).padStart(40, "0"),
  hash = (n) => "0x" + String(n).padStart(64, "0");
const profile = {
  enabled: true,
  chainId: 31337,
  networkName: "Hardhat",
  genesisHash: hash(1),
  activationBlock: 2,
  activationBlockHash: hash(2),
  ghostAcceptanceTx: hash(3),
  ghostAcceptanceFrames: 4,
  contracts: ["proxy", "relayAdapt", "wrappedNative", "ghostFactory"].map(
    (role, i) => ({
      role,
      address: addr(i + 1),
      codeHash: keccak256("0x6000"),
    }),
  ),
  rpcUrls: ["https://rpc.example.com"],
  poiNodes: ["https://poi.example.com"],
  artifactOrigins: ["https://artifacts.example.com"],
  trustedFeeSigners: ["0zk1" + "a".repeat(90)],
  wakuPeers: ["/dns4/waku.example.com/tcp/443/wss"],
};
function harness(deployments = [profile]) {
  let now = 1000,
    factoryCalls = 0,
    proofs = 0,
    broadcasts = 0,
    chain = "0x7a69",
    rejectSend = false,
    fundingError = false,
    onProve;
  const payload = {
    mnemonic: "test test test test test test test test test test test junk",
    outputs: [{ stealthAddress: addr(9) }],
    history: [],
  };
  const saved = [];
  const session = {
    snapshot: () => ({ spendable: "1000", total: "1000", checkedAt: now }),
    sync: async () => {},
    close: async () => {},
    shield: async (amount) => ({ to: addr(2), data: "0x1234", value: amount }),
    quote: async (amount, destination) => ({
      amount,
      destination,
      fee: 5n,
      expires: now + 80000,
    }),
    prove: async (q) => {
      proofs++;
      await onProve?.();
      return { transaction: { to: addr(2), data: "0x1234", value: 0n } };
    },
    broadcast: async () => {
      broadcasts++;
      assert.equal(saved.at(-1).history[0].state, "submitting");
      if (rejectSend) throw Error("timeout");
      return hash(7);
    },
  };
  const rpc = async (method, args = []) =>
    ({
      eth_chainId: chain,
      eth_getCode: "0x6000",
      eth_getTransactionReceipt: {
        transactionHash: hash(3),
        status: "0x1",
        type: "0x6",
        frameReceipts: Array.from({ length: 4 }, () => ({ status: "0x1" })),
        blockHash: hash(2),
        blockNumber: "0x2",
      },
    })[method] ??
    (method === "eth_getBlockByNumber"
      ? { hash: args[0] === "0x0" ? hash(1) : hash(2) }
      : undefined);
  const controller = new RailgunController({
    rpc,
    deployments,
    chainId: 31337,
    clock: () => now,
    context: () => payload,
    save: async () => saved.push(structuredClone(payload.railgun)),
    factory: async ({ persist }) => {
      factoryCalls++;
      await persist({
        walletID: "fixture",
        address: "0zkfixture",
        encryptionKey: "11".repeat(32),
      });
      return session;
    },
    prepareFunding: async () => ({ id: "funding-review", maxFee: "6" }),
    approveFunding: async () => {
      payload.history.unshift({ reviewId: "funding-review", hash: hash(8) });
      if (fundingError) throw Error("RPC outcome unknown");
      return hash(8);
    },
    cancelFunding: () => {},
  });
  return {
    controller,
    payload,
    saved,
    session,
    get factoryCalls() {
      return factoryCalls;
    },
    get proofs() {
      return proofs;
    },
    get broadcasts() {
      return broadcasts;
    },
    set now(n) {
      now = n;
    },
    set chain(s) {
      chain = s;
    },
    set fundingError(v) {
      fundingError = v;
    },
    set rejectSend(v) {
      rejectSend = v;
    },
    set onProve(f) {
      onProve = f;
    },
  };
}
const request = {
  kind: "unshield",
  amount: "10",
  maxFee: "10",
  destination: addr(9),
};
test("inactive deployment refuses setup and transfers before SDK loading", async () => {
  const h = harness([]);
  assert.equal(h.controller.status().enabled, false);
  await assert.rejects(h.controller.connect(), /not activated/);
  await assert.rejects(h.controller.prepare(request), /not activated/);
  assert.equal(h.factoryCalls, 0);
});
test("review is unsigned, bounded, owned and cancelable", async () => {
  const h = harness();
  await h.controller.connect();
  await assert.rejects(
    h.controller.prepare({ ...request, destination: addr(8) }),
    /owned/,
  );
  await assert.rejects(
    h.controller.prepare({ ...request, maxFee: "1" }),
    /fee/,
  );
  const q = await h.controller.prepare(request);
  assert.equal(q.quote, undefined);
  assert.equal(q.funding, undefined);
  assert.equal(h.proofs, 0);
  assert.equal(h.broadcasts, 0);
  assert.equal(q.gasPayer, "RAILGUN broadcaster");
  h.controller.cancel(q.id);
  await assert.rejects(h.controller.approve(q.id), /expired/);
});
test("approval journals before sending, is single-use and waits for reconciliation", async () => {
  const h = harness();
  await h.controller.connect();
  const q = await h.controller.prepare(request);
  const r = await h.controller.approve(q.id);
  assert.equal(r.hash, hash(7));
  assert.equal(h.proofs, 1);
  assert.equal(h.broadcasts, 1);
  assert.equal(h.saved.at(-1).history[0].state, "submitted");
  await assert.rejects(h.controller.approve(q.id), /expired/);
  await assert.rejects(h.controller.prepare(request), /Reconcile/);
});
test("uncertain broadcaster reply survives encrypted-journal persistence and blocks retries", async () => {
  const h = harness();
  await h.controller.connect();
  h.rejectSend = true;
  const q = await h.controller.prepare(request);
  await assert.rejects(h.controller.approve(q.id), /outcome is unknown/);
  assert.equal(h.saved.at(-1).history[0].state, "unknown");
  await assert.rejects(h.controller.prepare(request), /Reconcile/);
  assert.equal(h.broadcasts, 1);
});
test("expired reviews, chain changes and locking during proving cannot broadcast", async () => {
  for (const condition of ["expire", "chain", "lock", "proof-expire"]) {
    const h = harness();
    await h.controller.connect();
    const q = await h.controller.prepare(request);
    if (condition === "expire") h.now = 100000;
    if (condition === "chain") h.chain = "0x1";
    if (condition === "lock") h.onProve = () => h.controller.close();
    if (condition === "proof-expire")
      h.onProve = () => {
        h.now = 100000;
      };
    await assert.rejects(h.controller.approve(q.id));
    assert.equal(h.broadcasts, 0, condition);
  }
});
test("shielding uses the existing public funding approval and enforces its fee limit", async () => {
  const h = harness();
  await h.controller.connect();
  await assert.rejects(
    h.controller.prepare({ kind: "shield", amount: "10", maxFee: "5" }),
    /budget/,
  );
  const q = await h.controller.prepare({
    kind: "shield",
    amount: "10",
    maxFee: "10",
  });
  assert.equal(q.gasPayer, "Funding account");
  const result = await h.controller.approve(q.id);
  assert.equal(result.hash, hash(8));
  assert.equal(h.proofs, 0);
});

test("an uncertain shield keeps the transaction hash from the funding journal", async () => {
  const h = harness();
  await h.controller.connect();
  h.fundingError = true;
  const q = await h.controller.prepare({
    kind: "shield",
    amount: "10",
    maxFee: "10",
  });
  await assert.rejects(h.controller.approve(q.id), /outcome is unknown/);
  assert.equal(h.saved.at(-1).history[0].hash, hash(8));
  assert.equal(h.saved.at(-1).history[0].state, "unknown");
});
