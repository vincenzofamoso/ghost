import { keccak256, toHex } from "viem";
import { ACCOUNT_VERSION, FACTORY } from "./account.mjs";

export const GHOST_PROFILE = "ghost-devnet-0-v3";
export const REFERENCE_PROFILE = "sirius-interop-339b51f";
export const GHOST_SCHEME = String(
  BigInt(keccak256(toHex("GHOST/PQSAB/research/v1"))),
);
// Profiles are selected explicitly. A chain ID or byte length is never a selector.
export const PROFILES = Object.freeze({
  [GHOST_PROFILE]: Object.freeze({
    id: GHOST_PROFILE,
    schemeId: GHOST_SCHEME,
    suite: "ML-KEM-768",
    discoveryBytes: 1250,
    metaBytes: 1303,
    ciphertextBytes: 1088,
    runtimeBytes: 317,
    network: "hegota-devnet-0",
    provenance: "measured",
    chainId: 705632405,
    accountVersion: ACCOUNT_VERSION,
    factory: FACTORY,
  }),
  [REFERENCE_PROFILE]: Object.freeze({
    id: REFERENCE_PROFILE,
    schemeId: "3",
    suite: "ML-KEM-1024",
    discoveryBytes: 1634,
    metaBytes: 1687,
    ciphertextBytes: 1568,
    runtimeBytes: 183,
    network: "hegota-devnet-2",
    provenance: "synthetic",
    chainId: 705632405,
    factory: FACTORY,
    // This is the pinned fixture's stand-in, never a deployment target.
    initCodePrefix:
      "0x433235392d544553542d494e4954434f44452d5052454649582d4e4f542d5448452d5245464552454e43452d4143434f554e54",
  }),
});
export function requireProfile(id) {
  if (!Object.hasOwn(PROFILES, id))
    throw Error("Unknown interoperability profile");
  return PROFILES[id];
}
export function backupProfile(payload) {
  // Older backups have no profile tag. Only their original, explicit account
  // version authorizes interpreting them as the historical GHOST profile.
  if (
    payload?.accountVersion !== ACCOUNT_VERSION ||
    (payload.profile !== undefined && payload.profile !== GHOST_PROFILE)
  )
    throw Error("Unsupported backup profile; keep the original backup");
  return GHOST_PROFILE;
}
export function requireEvidenceContext(context) {
  const p = requireProfile(context?.profile);
  if (
    context.chainId !== p.chainId ||
    context.network !== p.network ||
    context.provenance !== p.provenance
  )
    throw Error(
      "Evidence profile, network and provenance must match explicitly",
    );
  return p;
}
