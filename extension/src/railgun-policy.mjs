import { getAddress, isAddress, keccak256, toHex } from "viem";
import { CHAIN_ID } from "./config.mjs";

// Activation is a reviewed release change, never a flag supplied by a website,
// RPC response, local-storage setting or downloaded configuration.
export const RAILGUN_DEPLOYMENTS = Object.freeze([]);
export const RAILGUN_SDK_VERSION = "11.3.5";
export const RAILGUN_DOCS = "https://docs.railgun.org/developer-guide";
export const RAILGUN_REVIEW_MS = 90_000;

const hash = /^0x[0-9a-f]{64}$/i;
const quantity = (value) => {
  if (!/^[0-9]{1,30}$/.test(String(value)))
    throw Error("Use a positive amount in native token units");
  const n = BigInt(value);
  if (n <= 0n) throw Error("Amount must be greater than zero");
  return n;
};
export function railgunAvailability(
  chainId = CHAIN_ID,
  deployments = RAILGUN_DEPLOYMENTS,
) {
  const profile = deployments.find((p) => p.chainId === chainId);
  return {
    chainId,
    enabled: profile?.enabled === true,
    network: profile?.networkName ?? null,
    status:
      profile?.enabled === true ? "verification-required" : "network-inactive",
    sdkVersion: RAILGUN_SDK_VERSION,
  };
}
export function requireRailgunProfile(
  chainId,
  deployments = RAILGUN_DEPLOYMENTS,
) {
  const p = deployments.find(
    (p) => p.chainId === chainId && p.enabled === true,
  );
  if (!p) throw Error("RAILGUN is not activated for this wallet network");
  if (
    !Number.isSafeInteger(p.chainId) ||
    p.chainId <= 0 ||
    typeof p.networkName !== "string" ||
    !hash.test(p.genesisHash) ||
    !Number.isSafeInteger(p.activationBlock) ||
    p.activationBlock < 1 ||
    !hash.test(p.activationBlockHash) ||
    !hash.test(p.ghostAcceptanceTx) ||
    ![4, 5].includes(p.ghostAcceptanceFrames) ||
    !Array.isArray(p.contracts) ||
    !["proxy", "relayAdapt", "wrappedNative", "ghostFactory"].every((role) =>
      p.contracts.some(
        (c) => c.role === role && isAddress(c.address) && hash.test(c.codeHash),
      ),
    ) ||
    !Array.isArray(p.poiNodes) ||
    p.poiNodes.length === 0 ||
    !Array.isArray(p.rpcUrls) ||
    p.rpcUrls.length === 0 ||
    !Array.isArray(p.artifactOrigins) ||
    p.artifactOrigins.length === 0 ||
    !Array.isArray(p.wakuPeers) ||
    p.wakuPeers.length === 0 ||
    !Array.isArray(p.trustedFeeSigners) ||
    p.trustedFeeSigners.length === 0 ||
    p.trustedFeeSigners.some(
      (a) => !/^0zk1[023456789acdefghjklmnpqrstuvwxyz]{30,180}$/.test(a),
    )
  )
    throw Error("Incomplete RAILGUN activation manifest");
  for (const u of [...p.poiNodes, ...p.rpcUrls, ...p.artifactOrigins]) {
    const url = new URL(u);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error(
        "RAILGUN endpoints must be reviewed HTTPS URLs without credentials",
      );
  }
  for (const c of p.contracts) {
    if (!isAddress(c.address) || !hash.test(c.codeHash))
      throw Error("Invalid deployment code pin");
    if (
      c.storage &&
      (!hash.test(c.storage.slot) || !hash.test(c.storage.value))
    )
      throw Error("Invalid implementation storage pin");
  }
  return p;
}
export async function verifyRailgunDeployment(profile, rpc) {
  const chain = BigInt(await rpc("eth_chainId"));
  if (chain !== BigInt(profile.chainId))
    throw Error("RAILGUN RPC network changed");
  const genesis = await rpc("eth_getBlockByNumber", ["0x0", false]);
  const fork = await rpc("eth_getBlockByNumber", [
    toHex(profile.activationBlock),
    false,
  ]);
  if (
    genesis?.hash?.toLowerCase() !== profile.genesisHash.toLowerCase() ||
    fork?.hash?.toLowerCase() !== profile.activationBlockHash.toLowerCase()
  )
    throw Error(
      "Network activation blocks do not match the reviewed deployment",
    );
  const receipt = await rpc("eth_getTransactionReceipt", [
    profile.ghostAcceptanceTx,
  ]);
  if (
    receipt?.status !== "0x1" ||
    receipt?.type !== "0x6" ||
    receipt.transactionHash?.toLowerCase() !==
      profile.ghostAcceptanceTx.toLowerCase() ||
    !receipt.blockHash
  )
    throw Error("Verified GHOST frame acceptance transaction is required");
  if (
    !Array.isArray(receipt.frameReceipts) ||
    receipt.frameReceipts.length !== profile.ghostAcceptanceFrames ||
    receipt.frameReceipts.some((f) => f.status !== "0x1")
  )
    throw Error(
      "GHOST acceptance transaction did not execute every required frame",
    );
  const canonical = await rpc("eth_getBlockByNumber", [
    receipt.blockNumber,
    false,
  ]);
  if (canonical?.hash !== receipt.blockHash)
    throw Error("GHOST acceptance transaction is not canonical");
  for (const contract of profile.contracts) {
    const code = await rpc("eth_getCode", [contract.address, "latest"]);
    if (
      code === "0x" ||
      keccak256(code).toLowerCase() !== contract.codeHash.toLowerCase()
    )
      throw Error("RAILGUN deployment bytecode changed: " + contract.role);
    if (contract.storage) {
      const value = await rpc("eth_getStorageAt", [
        contract.address,
        contract.storage.slot,
        "latest",
      ]);
      if (value?.toLowerCase() !== contract.storage.value.toLowerCase())
        throw Error("RAILGUN implementation changed: " + contract.role);
    }
  }
  if (BigInt(await rpc("eth_chainId")) !== chain)
    throw Error("RAILGUN RPC network changed");
  return true;
}
export function railgunAmount(value, maxValue) {
  const n = quantity(value);
  if (n > maxValue) throw Error("Amount exceeds the wallet transfer limit");
  return n;
}
export function ownedRailgunDestination(destination, outputs) {
  if (
    !isAddress(destination) ||
    !outputs.some(
      (o) => o.stealthAddress?.toLowerCase() === destination.toLowerCase(),
    )
  )
    throw Error("Select a receiving address owned by this GHOST wallet");
  return getAddress(destination);
}
export function validateRailgunTransaction(tx, profile, { kind, amount }) {
  const relay = profile.contracts.find((c) => c.role === "relayAdapt");
  if (
    !tx ||
    tx.to?.toLowerCase() !== relay.address.toLowerCase() ||
    !/^0x(?:[0-9a-f]{2})+$/i.test(tx.data ?? "") ||
    tx.data.length > 500_000 ||
    BigInt(tx.value ?? 0) !== (kind === "shield" ? BigInt(amount) : 0n) ||
    (tx.chainId !== undefined && BigInt(tx.chainId) !== BigInt(profile.chainId))
  )
    throw Error("RAILGUN returned an unexpected transaction");
  return { to: getAddress(tx.to), data: tx.data, value: BigInt(tx.value ?? 0) };
}
