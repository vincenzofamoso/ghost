import { DEVNET_ID, assessReceipt, rpcTransaction, frameCallRequest } from "./frames.mjs";
import { getAddress, isAddress, toHex, keccak256, padHex } from "viem";
export const RPC = "https://rpc.hegota-devnet-0.ethpandaops.io";
export const EXPLORER = "https://dora.hegota-devnet-0.ethpandaops.io";
export const ANNOUNCER = "0x55649E01B5Df198D18D95b5cc5051630cfD45564";
export const CHAIN_HEX = toHex(DEVNET_ID);
export class RpcError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.rejected = true;
  }
}
export function rpcClient(
  url = typeof document === "undefined"
    ? RPC
    : new URL("rpc", document.baseURI).href,
  fetcher = fetch,
) {
  let id = 0;
  return async (method, params = []) => {
    const ctl = new AbortController(),
      timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetcher(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ERPC-Use-Upstream": "*reth*" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
        signal: ctl.signal,
        referrerPolicy: "no-referrer",
      });
      const text = await r.text();
      if (text.length > 1500000)
        throw Error("RPC response exceeds research limit.");
      let data;
      try { data = JSON.parse(text); }
      catch { throw Error("Devnet RPC unavailable (HTTP " + r.status + ")."); }
      if (data.error && Number.isInteger(data.error.code) && typeof data.error.message === "string")
        throw new RpcError(
          String(data.error.message || "RPC rejected request.").slice(0, 240),
          data.error.code,
        );
      if (!r.ok) throw Error("Devnet RPC unavailable (HTTP " + r.status + ").");
      if (!Object.hasOwn(data, "result")) throw Error("Invalid RPC response.");
      return data.result;
    } finally {
      clearTimeout(timer);
    }
  };
}
export async function assertDevnet(rpc) {
  if (BigInt(await rpc("eth_chainId")) !== BigInt(DEVNET_ID))
    throw Error(
      "Wrong network. GHOST refuses every chain except Hegotá devnet-0.",
    );
}
export async function outputState(rpc, address) {
  await assertDevnet(rpc);
  const balance = BigInt(await rpc("eth_getBalance", [address, "latest"])),
    code = await rpc("eth_getCode", [address, "latest"]),
    nonce = BigInt(await rpc("eth_getTransactionCount", [address, "pending"]));
  return { balance, code, nonce };
}
export async function simulate(rpc, tx) {
  await assertDevnet(rpc);
  const result = await rpc("eth_simulateV1", [
    {
      blockStateCalls: [{ calls: [rpcTransaction(tx)] }],
      validation: true,
      traceTransfers: false,
    },
    "latest",
  ]);
  const calls = result?.[0]?.calls;
  if (
    !Array.isArray(result) || result.length !== 1 ||
    !Array.isArray(calls) || calls.length !== 1
  )
    throw Error("RPC did not return a recognizable simulation.");
  const call = calls[0];
  if (call.error)
    throw new RpcError(
      String(call.error.message || "Simulation failed.").slice(0, 240),
      call.error.code,
    );
  const frames = call.frameReceipts;
  if (!frames?.length)
    throw Error(
      "RPC returned no frame-level simulation evidence. This does not establish spendability.",
    );
  const assessed = assessReceipt(
    { frameReceipts: frames }, undefined, tx.frames.length,
  );
  if (assessed.state === "included")
    return {
      ...assessed,
      state: "simulated",
      text: "All planned frames simulated successfully. No transaction was submitted; inclusion is not established.",
    };
  if (assessed.state === "failed")
    return {
      ...assessed,
      text: "At least one planned frame failed or was skipped in simulation.",
    };
  return assessed;
}
export async function preflight(rpc, tx) {
  await assertDevnet(rpc);
  const call = frameCallRequest(tx);
  const corrupt = structuredClone(call);
  corrupt.frames[0].data = corrupt.frames[0].data.slice(0, -2) +
    (corrupt.frames[0].data.endsWith("00") ? "01" : "00");
  // Some devnet clients accept the request while ignoring its frames. A failed
  // proof must actually be rejected before a successful call is meaningful.
  let rejectedProof = false;
  try { await rpc("eth_call", [corrupt, "latest"]); }
  catch (e) {
    if (!e.rejected || !/proof frame failed/i.test(e.message)) throw e;
    rejectedProof = true;
  }
  if (!rejectedProof)
    throw Error("RPC accepted an invalid proof. Frame preflight is not trustworthy.");
  if (await rpc("eth_call", [call, "latest"]) !== "0x")
    throw Error("Unrecognized frame call result.");
  const estimate = await rpc("eth_estimateGas", [call, "latest"]);
  if (!/^0x[0-9a-f]{1,16}$/i.test(estimate ?? "") || BigInt(estimate) <= 0n || BigInt(estimate) > 2000000n)
    throw Error("Unrecognized or excessive frame gas estimate.");
  return {
    state: "preflight", gasEstimate: estimate,
    text: "Reth call and gas estimate passed; corrupt-proof control rejected. Estimated gas: " +
      BigInt(estimate).toLocaleString() + ". No transaction was submitted. This is not a frame receipt or inclusion evidence.",
  };
}
export async function sendFunding(provider, { from, to, value }) {
  const request = (method, params = []) => provider.request({ method, params });
  if (
    !isAddress(from) ||
    !isAddress(to) ||
    BigInt(value) <= 0n ||
    BigInt(value) > 10000000000000000n
  )
    throw Error("Invalid test funding; cap is 0.01 test ETH.");
  if ((await request("eth_chainId")) !== CHAIN_HEX)
    throw Error("Switch your wallet to Hegotá devnet-0 before funding.");
  const accounts = await request("eth_accounts");
  if (!accounts?.some((a) => a.toLowerCase() === from.toLowerCase()))
    throw Error("Wallet account changed. Reconnect before funding.");
  const tx = {
    from: getAddress(from),
    to: getAddress(to),
    chainId: CHAIN_HEX,
    value: toHex(BigInt(value)),
    data: "0x",
  };
  await request("eth_call", [tx, "pending"]);
  const estimate = BigInt(await request("eth_estimateGas", [tx]));
  if (estimate <= 0n || estimate > 1000000n)
    throw Error("Unexpected test funding gas estimate.");
  if ((await request("eth_chainId")) !== CHAIN_HEX)
    throw Error("Wallet network changed.");
  const current = await request("eth_accounts");
  if (!current?.some((a) => a.toLowerCase() === from.toLowerCase()))
    throw Error("Wallet account changed.");
  return request("eth_sendTransaction", [
    { ...tx, gas: toHex((estimate * 120n) / 100n) },
  ]);
}
export async function broadcast(rpc, signed) {
  await assertDevnet(rpc);
  return rpc("eth_sendRawTransaction", [signed.raw]);
}
const NATIVE_LOG = "0xfffffffffffffffffffffffffffffffffffffffe";
const TRANSFER_TOPIC = keccak256(toHex("Transfer(address,address,uint256)"));
export function hasNativeTransfer(receipt, { sender, destination, amount }) {
  // Hegotá emits native-ETH Transfer logs (EIP-7708). Require the event in the
  // SENDER frame itself: a successful no-op frame must not count as a payment.
  return receipt?.frameReceipts?.at(-1)?.logs?.some((log) =>
    log.address?.toLowerCase() === NATIVE_LOG && !log.removed &&
    log.topics?.length === 3 && log.topics[0]?.toLowerCase() === TRANSFER_TOPIC &&
    log.topics[1]?.toLowerCase() === padHex(sender, { size: 32 }).toLowerCase() &&
    log.topics[2]?.toLowerCase() === padHex(destination, { size: 32 }).toLowerCase() &&
    /^0x[0-9a-f]{64}$/i.test(log.data ?? "") && BigInt(log.data) === BigInt(amount)
  ) === true;
}
export async function inspectSpend(rpc, attempt) {
  await assertDevnet(rpc);
  const receipt = await rpc("eth_getTransactionReceipt", [attempt.hash]);
  const result = assessReceipt(receipt, attempt.hash, attempt.frameCount);
  if (result.state !== "included") return { receipt, result };
  if (!/^0x[0-9a-f]{1,16}$/i.test(receipt.blockNumber ?? "") || BigInt(receipt.blockNumber) === 0n)
    throw Error("Receipt block is unavailable; payment verification is incomplete.");
  const block = receipt.blockNumber, before = toHex(BigInt(block) - 1n);
  const [code, senderBefore, senderAfter, destinationBefore, destinationAfter] = await Promise.all([
    rpc("eth_getCode", [attempt.sender, block]),
    rpc("eth_getBalance", [attempt.sender, before]),
    rpc("eth_getBalance", [attempt.sender, block]),
    rpc("eth_getBalance", [attempt.destination, before]),
    rpc("eth_getBalance", [attempt.destination, block]),
  ]);
  const transferVerified = hasNativeTransfer(receipt, attempt);
  const accountCodeMatches = code.toLowerCase() === attempt.runtime.toLowerCase();
  const paymentVerified = transferVerified && accountCodeMatches;
  return { receipt, result: {
    ...result, paymentVerified, transferVerified, accountCodeMatches,
    text: paymentVerified
      ? "Payment verified: all frames included, committed account code matches and the SENDER frame records the exact native-ETH transfer. Inclusion is not finality."
      : "Frames included, but the expected payment was not verified. Check native transfer evidence and account code; do not treat this as a completed payment.",
    balanceEvidence: { block, senderBefore, senderAfter, destinationBefore, destinationAfter,
      senderDeltaWei: String(BigInt(senderAfter) - BigInt(senderBefore)),
      destinationDeltaWei: String(BigInt(destinationAfter) - BigInt(destinationBefore)),
      scope: "Block-boundary balances can include other transactions in the same block. The transfer is bound by its frame log.",
    },
    feeWei: /^0x[0-9a-f]+$/i.test(receipt.gasUsed ?? "") && /^0x[0-9a-f]+$/i.test(receipt.effectiveGasPrice ?? "")
      ? String(BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice)) : null,
  } };
}
