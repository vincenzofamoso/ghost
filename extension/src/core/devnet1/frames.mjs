import { shake256 } from "@noble/hashes/sha3.js";
import {
  concatHex,
  toHex,
  hexToBytes,
  bytesToHex,
  toRlp,
  getAddress,
  isAddress,
} from "viem";
import { CHAIN_ID, MAX_AMOUNT, MAX_FEE, requireContext } from "./profile.mjs";
import { FACTORY, LEAN, claim } from "./account.mjs";
export {
  encodeFrameTransaction,
  rpcTransaction,
  frameCallRequest,
  assessReceipt,
} from "../frames.mjs";
const q = (n) => (BigInt(n) === 0n ? "0x" : toHex(BigInt(n)));
export function fields(tx, elide = false) {
  if (tx.chainId !== CHAIN_ID) throw Error("Wrong devnet-1 chain");
  return [
    q(tx.chainId),
    [],
    q(tx.nonce),
    tx.sender,
    tx.frames.map((f) => {
      let data = f.data,
        flags = f.flags;
      if (elide && f.mode === 3) {
        if (flags !== 0) throw Error("Expected a complete, unelided proof");
        const b = hexToBytes(data),
          end = 2 + b[0] + b[1];
        if (b[0] < 32 || b[0] > 64 || b[1] < 32 || b[1] > 64 || end > b.length)
          throw Error("Invalid proof claim");
        data = concatHex([
          bytesToHex(b.slice(0, end)),
          toHex(b.length - end, { size: 4 }),
        ]);
        flags |= 0x40;
      }
      return [
        q(f.mode),
        q(flags),
        f.target || "0x",
        [q(f.gasLimit), q(f.stateGasLimit)],
        q(f.value),
        data,
      ];
    }),
    [q(tx.maxFee), q(tx.maxPriorityFeePerGas)],
    [],
  ];
}
export const signatureHash = (tx) =>
  bytesToHex(
    shake256(hexToBytes(concatHex(["0x06", toRlp(fields(tx, true))])), {
      dkLen: 40,
    }),
  );
export const transactionHash = (tx) => signatureHash(tx).slice(0, 66);
export function makePlan(
  output,
  {
    destination,
    amount,
    nonce = 0n,
    maxFee = 2000000000000000n,
    priority = 1000000n,
    deployed = false,
    chainId = CHAIN_ID,
  },
) {
  requireContext(output);
  if (chainId !== CHAIN_ID) throw Error("Wrong devnet-1 chain");
  if (
    !isAddress(destination) ||
    /^0x0+$/i.test(destination) ||
    destination.toLowerCase() === output.address.toLowerCase()
  )
    throw Error("Choose a different valid destination");
  amount = BigInt(amount);
  maxFee = BigInt(maxFee);
  nonce = BigInt(nonce);
  priority = BigInt(priority);
  if (
    amount <= 0n ||
    amount > MAX_AMOUNT ||
    maxFee <= 0n ||
    maxFee > MAX_FEE ||
    nonce < 0n ||
    nonce >= 2n ** 64n ||
    priority < 0n ||
    priority > 100000000000n
  )
    throw Error("Transfer or fee exceeds devnet research limits");
  const f = (mode, flags, target, gasLimit, stateGasLimit, data) => ({
    mode,
    flags,
    target,
    gasLimit,
    stateGasLimit,
    value: 0n,
    data,
  });
  const frames = [
    f(
      3,
      0,
      LEAN,
      23600,
      0,
      concatHex([claim(output.publicKey), "0x" + "00".repeat(6772)]),
    ),
  ];
  if (!deployed)
    frames.push(
      f(
        0,
        0,
        FACTORY,
        65000,
        500000,
        concatHex([output.salt, output.initCode]),
      ),
    );
  frames.push(f(1, 3, output.address, 10000, 0, claim(output.publicKey)));
  frames.push(
    f(
      2,
      0,
      output.address,
      50000,
      250000,
      concatHex([getAddress(destination), toHex(amount, { size: 32 })]),
    ),
  );
  return {
    chainId,
    nonce,
    sender: output.address,
    frames,
    maxFee,
    maxPriorityFeePerGas: priority,
  };
}
