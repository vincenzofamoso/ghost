export const PROFILE = "ghost-hegota-devnet-1-v1";
export const ACCOUNT_VERSION = "ghost-pqsab-devnet-1-v1";
export const CHAIN_ID = 702633016;
export const CHAIN_HEX = "0x29e15438";
export const GENESIS =
  "0x7dac4ac0870055e4944c45803ed0fedfb860324968dba9300bdc84a7cf2c94a4";
export const RPC = "https://rpc.hegota-devnet-1.ethpandaops.io";
export const EXPLORER = "https://dora.hegota-devnet-1.ethpandaops.io";
export const FAUCET = "https://faucet.hegota-devnet-1.ethpandaops.io/";
// Private experimental suite, not a registration or claim to standard scheme 3.
export const SCHEME_ID = 0x47480101;
export const META_TAG = "0x47480101";
export const META_BYTES = 4 + 1634 + 40;
export const MAX_AMOUNT = 10000000000000000n;
export const MAX_FEE = 5000000000000000n;
export function requireContext(value) {
  if (
    value?.profile !== PROFILE ||
    value?.chainId !== CHAIN_ID ||
    value?.accountVersion !== ACCOUNT_VERSION
  )
    throw Error(
      "Expected the explicit GHOST devnet-1 profile. Keep other backups in their original wallet.",
    );
}
