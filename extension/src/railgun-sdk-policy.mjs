import { NETWORK_CONFIG } from "@railgun-community/shared-models";
export function assertSDKProfile(profile) {
  const proxy = profile.contracts.find((c) => c.role === "proxy");
  if (
    !proxy?.storage ||
    !profile.contracts.some((c) => c.role === "implementation")
  )
    throw Error(
      "Pin the RAILGUN proxy implementation before activating a network",
    );
  const network = NETWORK_CONFIG[profile.networkName];
  if (!network || network.chain.id !== profile.chainId)
    throw Error("The pinned RAILGUN SDK does not support this network");
  const values = {
    proxy: network.proxyContract,
    relayAdapt: network.relayAdaptContract,
    wrappedNative: network.baseToken.wrappedAddress,
  };
  for (const [role, address] of Object.entries(values))
    if (
      profile.contracts.find((c) => c.role === role)?.address.toLowerCase() !==
      address?.toLowerCase()
    )
      throw Error(
        "RAILGUN SDK deployment does not match the reviewed manifest",
      );
  return network;
}
