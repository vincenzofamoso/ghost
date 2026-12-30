import { keccak256 } from "viem";
import { rpcClient, hasNativeTransfer } from "../network.mjs";
import { FACTORY, FACTORY_CODE_HASH } from "../account.mjs";
import { assessReceipt, frameCallRequest, transactionHash } from "./frames.mjs";
import { CHAIN_ID, GENESIS, RPC, requireContext } from "./profile.mjs";
export function client() {
  return rpcClient(
    typeof document === "undefined" || location.protocol === "chrome-extension:"
      ? RPC
      : new URL("rpc?network=devnet-1", document.baseURI).href,
  );
}
export async function assertNetwork(rpc) {
  if (BigInt(await rpc("eth_chainId")) !== BigInt(CHAIN_ID))
    throw Error("Wrong network: select Hegota devnet-1");
  const genesis = await rpc("eth_getBlockByNumber", ["0x0", false]);
  if (genesis?.hash?.toLowerCase() !== GENESIS)
    throw Error(
      "Devnet-1 genesis mismatch; this wallet does not support a reset network",
    );
}
export async function state(rpc, output) {
  requireContext(output);
  await assertNetwork(rpc);
  const [balance, code, nonce, factory] = await Promise.all([
    rpc("eth_getBalance", [output.address, "latest"]),
    rpc("eth_getCode", [output.address, "latest"]),
    rpc("eth_getTransactionCount", [output.address, "pending"]),
    rpc("eth_getCode", [FACTORY, "latest"]),
  ]);
  if (keccak256(factory) !== FACTORY_CODE_HASH)
    throw Error("Unexpected devnet-1 factory code");
  if (code !== "0x" && code.toLowerCase() !== output.runtime.toLowerCase())
    throw Error("Output contains unexpected account code");
  return {
    balance: BigInt(balance),
    nonce: BigInt(nonce),
    deployed: code !== "0x",
  };
}
export async function preflight(rpc, tx) {
  await assertNetwork(rpc);
  if (tx.chainId !== CHAIN_ID) throw Error("Wrong transaction chain");
  const call = frameCallRequest(tx),
    bad = structuredClone(call);
  bad.frames[0].data =
    bad.frames[0].data.slice(0, -2) +
    (bad.frames[0].data.endsWith("00") ? "01" : "00");
  let rejects = false;
  try {
    await rpc("eth_call", [bad, "latest"]);
  } catch (e) {
    if (
      !e.rejected ||
      !/proof frame failed|invalid.*proof|proof.*invalid|signature.*invalid|invalid.*signature/i.test(
        e.message,
      )
    )
      throw e;
    rejects = true;
  }
  if (!rejects)
    throw Error("RPC accepted an invalid proof; preflight is not trustworthy");
  if ((await rpc("eth_call", [call, "latest"])) !== "0x")
    throw Error("Unrecognized devnet-1 call result");
  const gas = await rpc("eth_estimateGas", [call, "latest"]);
  if (
    !/^0x[0-9a-f]{1,16}$/i.test(gas) ||
    BigInt(gas) <= 0n ||
    BigInt(gas) > 2000000n
  )
    throw Error("Unrecognized devnet-1 gas estimate");
  return {
    gasEstimate: gas,
    text: "Call and gas estimate passed; corrupt proof rejected. No transaction submitted.",
  };
}
export async function inspect(rpc, attempt) {
  requireContext(attempt?.output);
  if (
    attempt.tx?.chainId !== CHAIN_ID ||
    attempt.tx.sender?.toLowerCase() !== attempt.output.address.toLowerCase() ||
    transactionHash(attempt.tx).toLowerCase() !== attempt.hash?.toLowerCase()
  )
    throw Error("Saved transaction does not match its devnet-1 payment hash");
  await assertNetwork(rpc);
  const receipt = await rpc("eth_getTransactionReceipt", [attempt.hash]);
  const result = assessReceipt(receipt, attempt.hash, attempt.tx.frames.length);
  if (result.state !== "included") return { ...result, paymentVerified: false };
  if (
    !/^0x[0-9a-f]+$/i.test(receipt.blockNumber) ||
    BigInt(receipt.blockNumber) === 0n
  )
    throw Error("Receipt block unavailable");
  const code = await rpc("eth_getCode", [
    attempt.output.address,
    receipt.blockNumber,
  ]);
  const f = attempt.tx.frames.at(-1),
    destination = "0x" + f.data.slice(2, 42),
    amount = BigInt("0x" + f.data.slice(42));
  const paymentVerified =
    code.toLowerCase() === attempt.output.runtime.toLowerCase() &&
    hasNativeTransfer(receipt, {
      sender: attempt.output.address,
      destination,
      amount,
    });
  return {
    ...result,
    paymentVerified,
    text: paymentVerified
      ? "Payment verified by all frame receipts, exact account runtime and native transfer event. Inclusion is not finality."
      : "Frames included, but the expected payment was not verified.",
  };
}
export async function broadcast(rpc, signed) {
  await assertNetwork(rpc);
  return rpc("eth_sendRawTransaction", [signed.raw]);
}
