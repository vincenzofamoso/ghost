import {
  concatHex,
  toHex,
  toRlp,
  keccak256,
  hexToBytes,
  bytesToHex,
  getAddress,
  padHex,
  isAddress,
} from "viem";
import { FACTORY, LEAN, SECP } from "./account.mjs";
import { CHAIN_ID } from "../config.mjs";
// Preserve the exported name used by the pinned core while keeping the active
// extension network in one reviewed configuration module.
export const DEVNET_ID = CHAIN_ID;
export const ZERO32 = "0x" + "00".repeat(32);
const q = (value) => (BigInt(value) === 0n ? "0x" : toHex(BigInt(value)));
export function fields(tx, elide = false) {
  return [
    q(tx.chainId),
    [],
    q(tx.nonce),
    tx.sender,
    tx.frames.map((f) => [
      q(f.mode),
      q(f.flags),
      f.target || "0x",
      [q(f.gasLimit), q(f.stateGasLimit)],
      q(f.value),
      elide && f.mode === 3
        ? [f.data.slice(0, 130), q((f.data.length - 130) / 2)]
        : f.data,
    ]),
    [q(tx.maxFee), q(tx.maxPriorityFeePerGas)],
    [],
  ];
}
export const signatureHash = (tx) =>
  keccak256(concatHex(["0x06", toRlp(fields(tx, true))]));
export const encodeFrameTransaction = (tx) =>
  concatHex(["0x06", toRlp(fields(tx))]);
export const transactionHash = (tx) =>
  keccak256(
    concatHex([
      "0x06",
      toRlp([
        signatureHash(tx),
        keccak256(
          concatHex(
            tx.frames
              .filter((f) => f.mode === 3)
              .map((f) => keccak256("0x" + f.data.slice(130))),
          ),
        ),
      ]),
    ]),
  );
export function makePlan(
  output,
  {
    destination,
    amount,
    nonce = 0,
    maxFee = 2000000000000000n,
    priority = 1000000000n,
    deployed = false,
    chainId = DEVNET_ID,
  },
) {
  if (chainId !== DEVNET_ID && chainId !== 31337)
    throw Error(
      "Only Hegota or an isolated local chain is allowed.",
    );
  if (
    !isAddress(destination) ||
    getAddress(destination) === "0x" + "00".repeat(20) ||
    destination.toLowerCase() === output.address.toLowerCase()
  )
    throw Error("Choose a different valid destination.");
  amount = BigInt(amount);
  maxFee = BigInt(maxFee);
  if (
    amount <= 0n ||
    amount > 10000000000000000n ||
    maxFee <= 0n ||
    maxFee > 5000000000000000n
  )
    throw Error(
      "Transfer limit: 0.01 ETH; maximum fee budget: 0.005 ETH.",
    );
  const frame = (
    mode,
    flags,
    target,
    gasLimit,
    stateGasLimit,
    value,
    data,
  ) => ({
    mode,
    flags,
    target,
    gasLimit,
    stateGasLimit,
    value: BigInt(value),
    data,
  });
  const proof = (target, key, length, gas) =>
    frame(
      3,
      0,
      target,
      gas,
      0,
      0,
      concatHex([key, ZERO32, "0x" + "00".repeat(length)]),
    );
  const frames = [proof(LEAN, output.claimKey, 5682, 21300)];
  if (output.mode === 2)
    // Native verification costs 3,000 gas after the 100-gas warm entry charge.
    frames.push(proof(SECP, padHex(output.ecAddress, { size: 32 }), 65, 3100));
  if (!deployed)
    frames.push(
      frame(
        0,
        0,
        FACTORY,
        65000,
        500000,
        0,
        concatHex([output.salt, output.initCode]),
      ),
    );
  frames.push(
    frame(
      1,
      3,
      output.address,
      10000,
      0,
      0,
      concatHex([LEAN, output.claimKey]),
    ),
  );
  frames.push(
    frame(
      2,
      0,
      output.address,
      50000,
      250000,
      0,
      concatHex([getAddress(destination), toHex(amount, { size: 32 })]),
    ),
  );
  return {
    chainId,
    nonce: BigInt(nonce),
    sender: output.address,
    frames,
    maxFee,
    maxPriorityFeePerGas: BigInt(priority),
  };
}
export function rpcTransaction(tx) {
  return {
    type: "0x6",
    chainId: toHex(tx.chainId),
    nonceKeys: [],
    nonce: toHex(tx.nonce),
    sender: tx.sender,
    from: tx.sender,
    frames: tx.frames.map((f) => ({
      ...f,
      mode: toHex(f.mode),
      flags: toHex(f.flags),
      gasLimit: toHex(f.gasLimit),
      stateGasLimit: toHex(f.stateGasLimit),
      value: toHex(f.value),
    })),
    maxFee: toHex(tx.maxFee),
    maxPriorityFeePerGas: toHex(tx.maxPriorityFeePerGas),
    blobVersionedHashes: [],
  };
}
// Hegotá Reth's call/estimate dialect differs from the signed RLP field names.
export function frameCallRequest(tx) {
  const call = rpcTransaction(tx);
  delete call.sender;
  delete call.nonceKeys;
  delete call.blobVersionedHashes;
  call.frames = call.frames.map(({ gasLimit, stateGasLimit, ...frame }) => ({
    ...frame, executionGas: gasLimit, stateGas: stateGasLimit,
  }));
  return call;
}
export function assessReceipt(receipt, expected, expectedFrames) {
  if (!receipt)
    return {
      state: "pending",
      text: "Not included. A returned hash is not a receipt.",
    };
  if (
    expected &&
    receipt.transactionHash?.toLowerCase() !== expected.toLowerCase()
  )
    throw Error("Receipt hash mismatch");
  const frames = receipt.frameReceipts;
  if (!Array.isArray(frames) || !frames.length)
    return {
      state: "unknown",
      text: "Frame receipts unavailable. Top-level status cannot establish success.",
    };
  if (expectedFrames !== undefined && frames.length !== expectedFrames)
    return {
      state: "unknown",
      text: "Frame receipt count does not match the reviewed transaction.",
    };
  if (frames.some((f) =>
    !f || typeof f !== "object" || !["0x0", "0x1", "0x2"].includes(f.status)
  ))
    return { state: "unknown", text: "Unrecognized frame status." };
  const success = frames.every((f) => f.status === "0x1");
  return {
    state: success ? "included" : "failed",
    text: success
      ? "All frames included successfully. This is not finality."
      : "At least one frame failed or was skipped.",
    frames: frames.map((f) => ({ status: f.status, gasUsed: f.gasUsed })),
    gasUsed: receipt.gasUsed,
  };
}
export function planSummary(tx) {
  return {
    schema: "ghost/frame-plan/v1",
    chainId: tx.chainId,
    sender: tx.sender,
    nonce: String(tx.nonce),
    signatureHash: signatureHash(tx),
    maxFeeWei: String(tx.maxFee),
    frames: tx.frames.map((f) => ({
      mode: ["DEFAULT", "VERIFY", "SENDER", "PROOF"][f.mode],
      target: f.target,
      executionBudget: f.gasLimit,
      stateBudget: f.stateGasLimit,
      dataBytes: (f.data.length - 2) / 2,
    })),
    scope:
      "GHOST native-ETH layout. Publishing this plan can reveal the recipient commitment.",
  };
}
