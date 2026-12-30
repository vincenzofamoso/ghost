// This probe never submits a transaction. Only public, disposable test seeds
// and RPC state overrides are used. Do not interpret eth_call as a payment.
import assert from "node:assert/strict";
import { concatHex, hexToBytes, bytesToHex, toHex } from "viem";
import {
  identity,
  generateOutput,
  prepare,
  destroy,
} from "../src/devnet1/wallet.mjs";
import { assertNetwork } from "../src/devnet1/network.mjs";
import { RPC, PROFILE, CHAIN_ID } from "../src/devnet1/profile.mjs";
import { signatureHash, frameCallRequest } from "../src/devnet1/frames.mjs";
import { claim } from "../src/devnet1/account.mjs";
import { rpcClient } from "../src/network.mjs";
const underlying = rpcClient(RPC);
const rpc = (method, params) => {
  if (!["eth_chainId", "eth_getBlockByNumber", "eth_call"].includes(method))
    throw Error("Read-only probe refuses this RPC method");
  return underlying(method, params);
};
await assertNetwork(rpc);
const owner = await identity(new Uint8Array(32).fill(73));
const checks = [];
try {
  const output = generateOutput(owner.meta);
  const overrides = { [output.address]: { balance: "0x2386f26fc10000" } };
  for (const kind of [
    "valid",
    "corrupt-proof",
    "wrong-claim",
    "failed-payment",
  ]) {
    const signed = await prepare(owner, output.envelope, {
      destination: "0x" + "11".repeat(20),
      amount: 1n,
    });
    if (kind === "wrong-claim")
      signed.tx.frames.at(-2).data = "0x" + "00".repeat(82);
    if (kind === "failed-payment")
      signed.tx.frames.at(-1).data = concatHex([
        "0x" + "11".repeat(20),
        toHex(10n ** 18n, { size: 32 }),
      ]);
    if (kind !== "valid")
      signed.tx.frames[0].data = concatHex([
        claim(owner.publicKey),
        bytesToHex(owner.pq.sign(hexToBytes(signatureHash(signed.tx)))),
      ]);
    const call = frameCallRequest(signed.tx);
    if (kind === "corrupt-proof")
      call.frames[0].data =
        call.frames[0].data.slice(0, -2) +
        (call.frames[0].data.endsWith("00") ? "01" : "00");
    let result, error;
    try {
      result = await rpc("eth_call", [call, "latest", overrides]);
    } catch (e) {
      error = e;
    }
    if (kind === "valid") assert.equal(result, "0x");
    if (kind === "corrupt-proof")
      assert.match(error?.message || "", /proof frame failed/i);
    if (kind === "wrong-claim")
      assert.match(error?.message || "", /VERIFY frame failed/i);
    checks.push({
      case: kind,
      result: result ?? null,
      rejection: error?.message ?? null,
    });
  }
  console.log(
    JSON.stringify(
      {
        profile: PROFILE,
        chainId: CHAIN_ID,
        checkedAt: new Date().toISOString(),
        provenance: "read-only calls with temporary state overrides",
        submitted: false,
        paymentVerified: false,
        checks,
        limitation:
          "RPC eth_call can accept a failed SENDER frame. It cannot establish a payment; require included frame receipts, exact runtime and native transfer evidence.",
      },
      null,
      2,
    ),
  );
} finally {
  destroy(owner);
}
