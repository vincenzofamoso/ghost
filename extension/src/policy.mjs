import { getAddress, isHex, isAddress } from "viem";
import { CHAIN_ID, MAX_VALUE } from "./config.mjs";
export function fail(message, code = -32602) {
  throw Object.assign(new Error(message), { code });
}
export function quantity(value, name) {
  if (typeof value !== "string" || !/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value))
    fail(`Invalid ${name}`);
  return BigInt(value);
}
export function normalizeTransaction(input, account) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Transaction object required");
  if (
    Object.keys(input).some(
      (k) =>
        ![
          "from",
          "to",
          "value",
          "data",
          "chainId",
          "gas",
          "maxFeePerGas",
          "maxPriorityFeePerGas",
        ].includes(k),
    )
  )
    fail("Unsupported transaction field");
  if (
    input.chainId !== undefined &&
    quantity(input.chainId, "chain") !== BigInt(CHAIN_ID)
  )
    fail("Select Hegota", 4902);
  if (
    input.from !== undefined &&
    (!isAddress(input.from) || getAddress(input.from) !== getAddress(account))
  )
    fail("Account is not permitted", 4100);
  if (!isAddress(input.to) || /^0x0{40}$/i.test(input.to))
    fail("Valid destination required");
  const value = quantity(input.value ?? "0x0", "value");
  if (value > MAX_VALUE) fail("Transfer limit is 0.01 ETH");
  const data = input.data ?? "0x";
  if (!isHex(data, { strict: true }) || data.length % 2 || data.length > 32770)
    fail("Invalid or oversized calldata");
  for (const k of ["gas", "maxFeePerGas", "maxPriorityFeePerGas"])
    if (input[k] !== undefined) quantity(input[k], k);
  return {
    from: getAddress(account),
    to: getAddress(input.to),
    value,
    data: data.toLowerCase(),
    ...(input.gas ? { requestedGas: BigInt(input.gas) } : {}),
    ...(input.maxFeePerGas
      ? { requestedMaxFee: BigInt(input.maxFeePerGas) }
      : {}),
    ...(input.maxPriorityFeePerGas
      ? { requestedPriority: BigInt(input.maxPriorityFeePerGas) }
      : {}),
  };
}
export function isWalletPage(sender, runtime) {
  return (
    sender.id === runtime.id &&
    typeof sender.url === "string" &&
    sender.url.split(/[?#]/)[0] === runtime.getURL("wallet.html")
  );
}
export function pageOrigin(sender) {
  if (!sender.tab || sender.frameId !== 0)
    fail("Top-level website required", 4100);
  let u;
  try {
    u = new URL(sender.url);
  } catch {
    fail("Invalid requesting website", 4100);
  }
  if (!["https:", "http:"].includes(u.protocol))
    fail("Unsupported website", 4100);
  return u.origin;
}
export const READ_METHODS = new Set([
  "eth_blockNumber",
  "eth_gasPrice",
  "eth_getBalance",
  "eth_getCode",
  "eth_getTransactionCount",
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
  "eth_call",
  "eth_estimateGas",
  "eth_getBlockByNumber",
]);
export function validateRead(method, params) {
  if (
    !READ_METHODS.has(method) ||
    !Array.isArray(params) ||
    JSON.stringify(params).length > 40000
  )
    fail("Method is not supported", 4200);
  if (params.length > 2) fail("State overrides are not supported");
  if (
    ["eth_getBalance", "eth_getCode", "eth_getTransactionCount"].includes(
      method,
    ) &&
    !isAddress(params[0])
  )
    fail("Invalid address");
  if (
    ["eth_getTransactionReceipt", "eth_getTransactionByHash"].includes(
      method,
    ) &&
    !/^0x[0-9a-f]{64}$/i.test(params[0] ?? "")
  )
    fail("Invalid transaction hash");
  if (["eth_call", "eth_estimateGas"].includes(method)) {
    const tx = params[0];
    if (
      !tx ||
      typeof tx !== "object" ||
      Array.isArray(tx) ||
      Object.keys(tx).some(
        (k) => !["from", "to", "data", "value", "gas"].includes(k),
      )
    )
      fail("Invalid read transaction");
  }
  return params;
}
