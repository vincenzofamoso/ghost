import { DEVNET_ID, assessReceipt, rpcTransaction } from "./frames.mjs";
import { getAddress, isAddress, toHex, keccak256 } from "viem";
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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
        signal: ctl.signal,
        referrerPolicy: "no-referrer",
      });
      if (!r.ok) throw Error("Devnet RPC unavailable (HTTP " + r.status + ").");
      const text = await r.text();
      if (text.length > 1500000)
        throw Error("RPC response exceeds research limit.");
      const data = JSON.parse(text);
      if (data.error)
        throw new RpcError(
          String(data.error.message || "RPC rejected request.").slice(0, 240),
          data.error.code,
        );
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
