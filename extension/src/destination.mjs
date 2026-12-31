import { getAddress, isAddress } from "viem";

// Destination checks for the send form. Address poisoning works by placing
// a look-alike address (same first and last characters) in a victim's
// history, hoping it gets copied later. GHOST compares what was pasted with
// the addresses this wallet already knows.

const HEX40 = /^0x[0-9a-fA-F]{40}$/;
const EDGE = 4; // hex characters people usually compare at each end

function known(wallet = {}) {
  const out = new Map();
  const add = (address, label) => {
    if (!HEX40.test(String(address ?? ""))) return;
    const k = address.toLowerCase();
    if (!out.has(k) || (label && !out.get(k).label))
      out.set(k, { address: getAddress(address), label: label || "" });
  };
  const labels = wallet.labels ?? {};
  add(
    wallet.address,
    labels[String(wallet.address).toLowerCase()] || "Your funding account",
  );
  for (const o of wallet.outputs ?? [])
    add(
      o.address,
      labels[String(o.address).toLowerCase()] || "Your receiving account",
    );
  for (const h of wallet.history ?? [])
    add(h.to, labels[String(h.to).toLowerCase()]);
  for (const [a, l] of Object.entries(labels)) add(a, l);
  return out;
}

const edges = (a) =>
  a.slice(2, 2 + EDGE).toLowerCase() + a.slice(-EDGE).toLowerCase();

/**
 * Checks a destination before review.
 * Returns { level: "empty" | "ok" | "info" | "warn" | "error", text }.
 * "error" blocks the review; "warn" asks the user to look twice.
 */
export function checkDestination(input, wallet = {}, from = "") {
  const value = String(input ?? "").trim();
  if (!value) return { level: "empty", text: "" };
  if (!HEX40.test(value))
    return {
      level: "error",
      text: "Not an Ethereum address. It should be 0x followed by 40 characters.",
    };
  const hex = value.slice(2);
  const mixed = hex !== hex.toLowerCase() && hex !== hex.toUpperCase();
  if (mixed && !isAddress(value, { strict: true }))
    return {
      level: "error",
      text: "The capital letters do not match this address's checksum. A character was probably changed. Copy it again from the source.",
    };
  const k = value.toLowerCase();
  if (from && k === String(from).toLowerCase())
    return {
      level: "error",
      text: "This is the account you are sending from.",
    };
  const book = known(wallet);
  const hit = book.get(k);
  if (hit)
    return {
      level: "ok",
      text: hit.label
        ? "Known address: " + hit.label + "."
        : "You have sent to this address before.",
    };
  for (const entry of book.values())
    if (edges(entry.address) === edges(value))
      return {
        level: "warn",
        text:
          "Careful: this looks like " +
          (entry.label || "an address you used before") +
          " (" +
          entry.address.slice(0, 6) +
          "…" +
          entry.address.slice(-4) +
          ") but the middle is different. Address poisoning scams use look-alike addresses. Check every character.",
      };
  return {
    level: "info",
    text: "New address. GHOST has not seen it in this wallet before.",
  };
}

/**
 * Recent destinations from history (stored newest first), without the sender.
 */
export function recentDestinations(wallet = {}, from = "", max = 4) {
  const labels = wallet.labels ?? {};
  const seen = new Set();
  const out = [];
  for (const h of wallet.history ?? []) {
    const a = String(h.to ?? "");
    const k = a.toLowerCase();
    if (!HEX40.test(a) || seen.has(k) || k === String(from).toLowerCase())
      continue;
    seen.add(k);
    out.push({ address: getAddress(a), label: labels[k] || "" });
    if (out.length >= max) break;
  }
  return out;
}
