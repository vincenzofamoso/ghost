import { keccak256 } from "viem";

export const PAY_BASE = "https://ghostwallet.my/lab.html";
const META = /^0x[0-9a-f]{2606}$/i;

// Same format as the extension: 64 bits of keccak256 over the meta-address.
export function metaFingerprint(meta) {
  if (typeof meta !== "string" || !META.test(meta)) return null;
  return keccak256(meta.toLowerCase())
    .slice(2, 18)
    .toUpperCase()
    .match(/.{4}/g)
    .join(" · ");
}

// Payment requests keep the identity in the URL fragment, which browsers do
// not send to the server.
export function paymentLink(meta, base = PAY_BASE) {
  if (!metaFingerprint(meta))
    throw Error("Expected a 1,303-byte meta-address.");
  return base + "#pay=" + meta.toLowerCase();
}

export function parsePaymentHash(hash) {
  const m = /^#pay=(0x[0-9a-fA-F]+)$/.exec(hash || "");
  return m && metaFingerprint(m[1]) ? m[1].toLowerCase() : null;
}
