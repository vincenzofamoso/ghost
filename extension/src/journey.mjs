import { getAddress, isAddress } from "viem";
import { FAUCET } from "./config.mjs";
export function faucetURL(address) {
  if (!isAddress(address)) throw Error("A valid funding address is required");
  const url = new URL(FAUCET);
  url.searchParams.set("address", getAddress(address));
  return url.href;
}
export const JOURNEY_STEPS = [
  {
    title: "Get test ETH",
    short: "Faucet",
    description:
      "The faucet sends practice ETH to your ordinary funding account. This account pays for the practice transfer into a fresh receiving address.",
  },
  {
    title: "Create a fresh receiving address",
    short: "Receive",
    description:
      "A compatible sender combines your public receiving identity with fresh randomness to produce a new receiving account and a payment envelope. For this practice flow, GHOST creates an address owned by your wallet locally.",
  },
  {
    title: "Fund the receiving account",
    short: "Fund",
    description:
      "Move a small amount from your funding account to the fresh receiving address. This is a public ETH transfer. The receiving account holds the funds; your public receiving identity is not an address to send ETH to.",
  },
  {
    title: "Find the payment locally",
    short: "Discover",
    description:
      "Your wallet checks an envelope using its local viewing material and recognizes the receiving account it controls. An address created in this wallet is already known; scanning is for new published announcements, and importing an envelope also works.",
  },
  {
    title: "Review, sign and spend",
    short: "Spend",
    description:
      "Choose a destination and amount. GHOST prepares ownership proofs and the Hegota execution frames, checks the plan, and shows a review. Only your approval submits it. A signature or successful preflight is not a completed payment.",
  },
  {
    title: "Verify what arrived",
    short: "Verify",
    description:
      "A submitted hash is tracked until there is a receipt in the canonical chain. GHOST checks all planned frames, the receiving account code and the exact native transfer before marking a stealth payment included. Inclusion is not finality.",
  },
];
export function frameSteps(tx) {
  return tx.frames.map((f, index) => ({
    index: index + 1,
    kind:
      { 0: "create", 1: "verify", 2: "execute", 3: "proof" }[f.mode] ??
      "unknown",
    label:
      f.mode === 3
        ? index === 0
          ? "Post-quantum ownership proof"
          : "Additional ownership proof"
        : ({
            0: "Create receiving account",
            1: "Verify account permissions",
            2: "Execute payment",
          }[f.mode] ?? "Unrecognized frame"),
  }));
}
export function frameIllustration(mode = 1) {
  const modes = [3, ...(mode === 2 ? [3] : []), 0, 1, 2];
  return frameSteps({ frames: modes.map((mode) => ({ mode })) }).map((s) => ({
    ...s,
    conditional: s.kind === "create",
  }));
}
export function journeyModel(
  wallet,
  balances = {},
  selectedAddress,
  scan = null,
) {
  const outputs = wallet?.outputs ?? [],
    output =
      outputs.find(
        (o) => o.address.toLowerCase() === selectedAddress?.toLowerCase(),
      ) ??
      outputs[0] ??
      null;
  const address = output?.address,
    history = wallet?.history ?? [];
  const funding = address
    ? history.find(
        (h) =>
          h.kind === "transaction" &&
          h.from.toLowerCase() === wallet.address.toLowerCase() &&
          h.to.toLowerCase() === address.toLowerCase(),
      )
    : null;
  const spend = address
    ? history.find(
        (h) =>
          h.kind === "stealth" &&
          h.from.toLowerCase() === address.toLowerCase(),
      )
    : null;
  const fundingBalance =
      wallet && balances[wallet.address] !== undefined
        ? BigInt(balances[wallet.address])
        : null,
    receivingBalance =
      address && balances[address] !== undefined
        ? BigInt(balances[address])
        : null;
  const paymentLabel = spend
    ? ({
        included: "Payment included",
        failed: "Payment failed",
        unknown: "Outcome unknown",
        submitting: "Submission recorded",
        submitted: "Submitted; check receipt",
        rejected: "Submission rejected",
      }[spend.state] ?? "Check saved hash")
    : "No stealth payment submitted";
  const badges = [
    fundingBalance === null
      ? "Balance not checked"
      : fundingBalance > 0n
        ? "Funding balance observed"
        : "Funding account empty",
    output ? "Receiving envelope saved" : "No receiving address yet",
    receivingBalance !== null && receivingBalance > 0n
      ? "Receiving balance observed"
      : funding
        ? ({
            included: "Funding included",
            failed: "Funding failed",
            unknown: "Funding outcome unknown",
            submitted: "Funding submitted",
            submitting: "Funding recorded",
          }[funding.state] ?? "Check funding receipt")
        : receivingBalance === 0n
          ? "Receiving account empty"
          : "Funding not observed",
    output ? "Envelope known locally" : "No owned envelope yet",
    paymentLabel,
    spend?.state === "included"
      ? "Verified inclusion; not finality"
      : spend?.state === "failed"
        ? "Receipt shows a failed payment"
        : spend
          ? "Receipt still needs checking"
          : "No stealth receipt yet",
  ];
  return {
    output,
    funding,
    spend,
    fundingBalance,
    receivingBalance,
    scan,
    badges,
    mode: wallet?.mode ?? 1,
  };
}
