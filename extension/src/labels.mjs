import { formatEther, getAddress } from "viem";

export const LABEL_MAX = 40;

// Labels are private notes stored only inside the encrypted wallet.
export function cleanLabel(value) {
  if (typeof value !== "string") throw Error("Label must be text");
  const label = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (label.length > LABEL_MAX)
    throw Error(`Labels can be up to ${LABEL_MAX} characters`);
  if (/[\p{Cc}\p{Cf}]/u.test(label))
    throw Error("Labels cannot contain control characters");
  return label;
}

export function validLabels(labels, addresses) {
  if (labels === undefined) return true;
  if (!labels || typeof labels !== "object" || Array.isArray(labels))
    return false;
  const keys = Object.keys(labels);
  if (keys.length > 100) return false;
  const own = new Set(addresses.map((a) => a.toLowerCase()));
  for (const k of keys) {
    if (!own.has(k) || k !== k.toLowerCase()) return false;
    try {
      if (!labels[k] || cleanLabel(labels[k]) !== labels[k]) return false;
    } catch {
      return false;
    }
  }
  return true;
}

// Spreadsheet apps execute cells that start with these characters.
const csvCell = (v) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
};

export function historyCsv(history, labels = {}, explorer = "") {
  const label = (a) => labels[String(a).toLowerCase()] ?? "";
  const rows = [
    [
      "time_utc",
      "type",
      "state",
      "from",
      "from_label",
      "to",
      "to_label",
      "amount_eth",
      "max_fee_eth",
      "tx_hash",
      "explorer",
    ],
  ];
  for (const h of history)
    rows.push([
      new Date(h.createdAt).toISOString(),
      h.kind === "stealth" ? "stealth spend" : "funding transfer",
      h.state,
      getAddress(h.from),
      label(h.from),
      getAddress(h.to),
      label(h.to),
      formatEther(BigInt(h.value)),
      formatEther(BigInt(h.maxFee)),
      h.hash,
      explorer ? explorer + "/tx/" + h.hash : "",
    ]);
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
