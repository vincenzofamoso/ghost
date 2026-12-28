import test from "node:test";
import assert from "node:assert/strict";
import { keccak256 } from "viem";
import {
  railgunAvailability,
  requireRailgunProfile,
  verifyRailgunDeployment,
  ownedRailgunDestination,
  validateRailgunTransaction,
  railgunAmount,
} from "../src/railgun-policy.mjs";
const address = (n) => "0x" + n.toString(16).padStart(40, "0");
const hash = (n) => "0x" + n.toString(16).padStart(64, "0");
const code = "0x60006000";
export const profile = {
  enabled: true,
  chainId: 31337,
  networkName: "Hardhat",
  genesisHash: hash(1),
  activationBlock: 2,
  activationBlockHash: hash(2),
  ghostAcceptanceTx: hash(3),
  ghostAcceptanceFrames: 4,
  contracts: ["proxy", "relayAdapt", "wrappedNative", "ghostFactory"].map(
    (role, i) => ({ role, address: address(i + 1), codeHash: keccak256(code) }),
  ),
  rpcUrls: ["https://rpc.example.com"],
  poiNodes: ["https://poi.example.com"],
  artifactOrigins: ["https://artifacts.example.com"],
  trustedFeeSigners: ["0zk1" + "a".repeat(90)],
  wakuPeers: ["/dns4/waku.example.com/tcp/443/wss"],
};
function rpc(changes = {}) {
  return async (method, args = []) => {
    if (changes[method]) return changes[method](args);
    return (
      {
        eth_chainId: "0x7a69",
        eth_getCode: code,
        eth_getTransactionReceipt: {
          transactionHash: hash(3),
          status: "0x1",
          type: "0x6",
          frameReceipts: Array.from({ length: 4 }, () => ({ status: "0x1" })),
          blockNumber: "0x2",
          blockHash: hash(2),
        },
      }[method] ??
      (method === "eth_getBlockByNumber"
        ? { hash: args[0] === "0x0" ? hash(1) : hash(2) }
        : undefined)
    );
  };
}
test("Hegota and Ethereum remain inactive until a reviewed deployment is shipped", () => {
  for (const chain of [705632405, 1]) {
    assert.equal(railgunAvailability(chain).enabled, false);
    assert.throws(() => requireRailgunProfile(chain), /not activated/);
  }
  assert.equal(
    railgunAvailability(31337, [profile]).status,
    "verification-required",
  );
});
test("activation refuses incomplete profiles, unknown chains and credential-bearing endpoints", () => {
  assert.equal(requireRailgunProfile(31337, [profile]), profile);
  assert.throws(() => requireRailgunProfile(1, [profile]), /not activated/);
  for (const patch of [
    { ghostAcceptanceTx: null },
    { genesisHash: null },
    { activationBlock: 0 },
    { contracts: profile.contracts.slice(1) },
    { poiNodes: [] },
    { wakuPeers: [] },
    { artifactOrigins: [] },
  ])
    assert.throws(
      () => requireRailgunProfile(31337, [{ ...profile, ...patch }]),
      /Incomplete/,
    );
  for (const url of [
    "http://rpc.example.com",
    "https://user:password@rpc.example.com",
    "https://rpc.example.com?key=secret",
  ])
    assert.throws(
      () => requireRailgunProfile(31337, [{ ...profile, rpcUrls: [url] }]),
      /reviewed HTTPS/,
    );
});
test("activation verifies canonical fork, successful type-6 acceptance, deployment code and implementation pins", async () => {
  assert.equal(await verifyRailgunDeployment(profile, rpc()), true);
  for (const changes of [
    { eth_chainId: () => "0x1" },
    { eth_getBlockByNumber: () => ({ hash: hash(99) }) },
    {
      eth_getTransactionReceipt: () => ({
        status: "0x1",
        type: "0x2",
        blockHash: hash(2),
      }),
    },
    { eth_getCode: () => "0x" },
    { eth_getCode: () => "0x6001" },
  ])
    await assert.rejects(verifyRailgunDeployment(profile, rpc(changes)));
  const pinned = {
    ...profile,
    contracts: profile.contracts.map((c, i) =>
      i === 0 ? { ...c, storage: { slot: hash(7), value: hash(8) } } : c,
    ),
  };
  await assert.rejects(
    verifyRailgunDeployment(pinned, rpc({ eth_getStorageAt: () => hash(9) })),
    /implementation changed/,
  );
});
test("chain changes during deployment verification invalidate the session", async () => {
  let calls = 0;
  await assert.rejects(
    verifyRailgunDeployment(
      profile,
      rpc({ eth_chainId: () => (++calls === 1 ? "0x7a69" : "0x1") }),
    ),
    /network changed/,
  );
});
test("withdrawal requires an owned address; zero, oversized and malformed amounts are refused", () => {
  assert.equal(
    ownedRailgunDestination(address(9), [{ stealthAddress: address(9) }]),
    address(9),
  );
  assert.throws(
    () => ownedRailgunDestination(address(8), [{ stealthAddress: address(9) }]),
    /owned/,
  );
  for (const value of ["0", "-1", "1.5", "1e3", "0x1", "1001"])
    assert.throws(() => railgunAmount(value, 1000n));
  assert.equal(railgunAmount("1", 1000n), 1n);
});
test("populated SDK transactions are bounded to the reviewed relay and exact native value", () => {
  const tx = { to: address(2), data: "0x1234", value: 5n, chainId: 31337 };
  assert.equal(
    validateRailgunTransaction(tx, profile, { kind: "shield", amount: 5n })
      .value,
    5n,
  );
  for (const patch of [
    { to: address(9) },
    { data: "0x" },
    { value: 6n },
    { chainId: 1 },
  ])
    assert.throws(
      () =>
        validateRailgunTransaction({ ...tx, ...patch }, profile, {
          kind: "shield",
          amount: 5n,
        }),
      /unexpected/,
    );
  assert.throws(
    () =>
      validateRailgunTransaction(tx, profile, { kind: "unshield", amount: 5n }),
    /unexpected/,
  );
});

test("top-level success cannot activate a network when a GHOST frame failed or was skipped", async () => {
  for (const frameReceipts of [
    undefined,
    [{ status: "0x1" }],
    Array.from({ length: 4 }, (_, i) => ({ status: i === 3 ? "0x0" : "0x1" })),
  ])
    await assert.rejects(
      verifyRailgunDeployment(
        profile,
        rpc({
          eth_getTransactionReceipt: () => ({
            transactionHash: hash(3),
            status: "0x1",
            type: "0x6",
            blockHash: hash(2),
            blockNumber: "0x2",
            frameReceipts,
          }),
        }),
      ),
      /every required frame/,
    );
});
