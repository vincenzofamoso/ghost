export const CHAIN_ID = 705632405;
export const CHAIN_HEX = "0x2a0f1895";
export const RPC_URL = "https://rpc.hegota-devnet-0.ethpandaops.io";
export const EXPLORER = "https://dora.hegota-devnet-0.ethpandaops.io";
export const FAUCET = "https://faucet.hegota-devnet-0.ethpandaops.io/";
export const AUTO_LOCK_MS = 5 * 60 * 1000;
export const AUTO_LOCK_CHOICES = [1, 5, 15, 30];
export const autoLockMinutes = (m) =>
  AUTO_LOCK_CHOICES.includes(m) ? m : AUTO_LOCK_MS / 60000;
export const autoLockMs = (m) => autoLockMinutes(m) * 60000;
export const REVIEW_MS = 2 * 60 * 1000;
export const MAX_VALUE = 10000000000000000n;
export const MAX_FEE = 5000000000000000n;
export const BRAND = "GHOST: Hegota Stealth Wallet";
export const PROPOSAL_URL =
  "https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803";
export const SPEND_DISCLOSURE =
  "Spending reveals the claim key and links this spent output to your published receiving identity and other outputs spent under the same key, even if the destination is fresh.";
