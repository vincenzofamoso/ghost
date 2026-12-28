import test from "node:test";
import assert from "node:assert/strict";
import { NETWORK_CONFIG } from "@railgun-community/shared-models";
import { assertSDKProfile } from "../src/railgun-sdk-policy.mjs";
const ethereum = NETWORK_CONFIG.Ethereum;
const profile = {
  chainId: ethereum.chain.id,
  networkName: "Ethereum",
  contracts: [
    {
      role: "proxy",
      address: ethereum.proxyContract,
      storage: { slot: "fixture", value: "fixture" },
    },
    { role: "relayAdapt", address: ethereum.relayAdaptContract },
    { role: "wrappedNative", address: ethereum.baseToken.wrappedAddress },
    {
      role: "implementation",
      address: "0x0000000000000000000000000000000000000001",
    },
  ],
};
test("real SDK network metadata must match the reviewed proxy, relay, wrapped token and implementation", () => {
  assert.equal(assertSDKProfile(profile), ethereum);
  for (const patch of [
    { chainId: 705632405 },
    { networkName: "Hegota" },
    {
      contracts: profile.contracts.map((c) =>
        c.role === "relayAdapt"
          ? { ...c, address: "0x0000000000000000000000000000000000000002" }
          : c,
      ),
    },
  ])
    assert.throws(() => assertSDKProfile({ ...profile, ...patch }));
});
test("SDK activation refuses an unpinned upgradeable proxy", () => {
  assert.throws(
    () =>
      assertSDKProfile({
        ...profile,
        contracts: profile.contracts.filter((c) => c.role !== "implementation"),
      }),
    /implementation/,
  );
  assert.throws(
    () =>
      assertSDKProfile({
        ...profile,
        contracts: profile.contracts.map((c) =>
          c.role === "proxy" ? { ...c, storage: null } : c,
        ),
      }),
    /implementation/,
  );
});
