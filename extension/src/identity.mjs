import { keccak256, isHex } from "viem";

export const SIGNING_SLOTS = 100;

// Short, human-checkable fingerprint of a public stealth receiving identity.
// 64 bits of keccak256 over the exact meta-address bytes, in four groups.
export function identityFingerprint(meta) {
  if (typeof meta !== "string" || !isHex(meta) || meta.length < 4)
    throw Error("Unsupported receiving identity");
  const h = keccak256(meta.toLowerCase()).slice(2, 18).toUpperCase();
  return h.match(/.{4}/g).join(" · ");
}

// Usage state for the identity's post-quantum signing slots.
export function signingSlots(used, total = SIGNING_SLOTS) {
  if (!Number.isSafeInteger(used) || used < 0 || used > total)
    throw Error("Unsupported signing usage");
  const left = total - used,
    level =
      left === 0
        ? "full"
        : used >= total * 0.95
          ? "critical"
          : used >= total * 0.8
            ? "warn"
            : "ok";
  return {
    used,
    left,
    total,
    level,
    percent: Math.round((used / total) * 100),
  };
}

export function slotMessage({ left, level }) {
  if (level === "full")
    return "All signing slots on this identity are used. It can still receive, but it cannot sign new stealth spends.";
  if (level === "critical" || level === "warn")
    return `${left} signing slot${left === 1 ? "" : "s"} left on this identity. Each approved spend uses one, even if preflight fails.`;
  return "Each approved stealth spend uses one post-quantum signing slot, even if preflight fails.";
}

export const PAY_BASE = "https://ghostwallet.my/lab.html";

// A payment request link for the GHOST Lab. The identity travels in the URL
// fragment, which browsers do not send to the server.
export function paymentLink(meta) {
  identityFingerprint(meta);
  if (!/^0x[0-9a-fA-F]{2606}$/.test(meta))
    throw Error("Unsupported receiving identity");
  return PAY_BASE + "#pay=" + meta.toLowerCase();
}
