import { concatHex, getCreate2Address, keccak256, toHex } from "viem";
import { FACTORY, LEAN } from "../account.mjs";
export { FACTORY, LEAN };
// Devnet-1 HASCLAIM reads a length-prefixed claim from memory. This is a new
// account, never substituted for the historical 317-byte devnet-0 account.
const ops = {
  STOP: 0,
  EQ: 0x14,
  ISZERO: 0x15,
  SHR: 0x1c,
  KECCAK: 0x20,
  ADDRESS: 0x30,
  CALLER: 0x33,
  CALLDATALOAD: 0x35,
  CALLDATASIZE: 0x36,
  CALLDATACOPY: 0x37,
  CODECOPY: 0x39,
  MLOAD: 0x51,
  MSTORE: 0x52,
  JUMP: 0x56,
  JUMPI: 0x57,
  GAS: 0x5a,
  JUMPDEST: 0x5b,
  PUSH0: 0x5f,
  CALL: 0xf1,
  REVERT: 0xfd,
  TXPARAM: 0xb0,
  FRAMEPARAM: 0xb3,
  HASCLAIM: 0xb4,
  APPROVE: 0xaa,
};
function assemble(build) {
  const bytes = [],
    labels = {},
    refs = [];
  const a = {
    op(n) {
      bytes.push(ops[n]);
    },
    push(n) {
      if (BigInt(n) === 0n) {
        bytes.push(ops.PUSH0);
        return;
      }
      let h = BigInt(n).toString(16);
      h = h.padStart(Math.ceil(h.length / 2) * 2, "0");
      bytes.push(
        0x5f + h.length / 2,
        ...h.match(/../g).map((x) => parseInt(x, 16)),
      );
    },
    ref(n) {
      bytes.push(0x61, 0, 0);
      refs.push([bytes.length - 2, n]);
    },
    label(n) {
      labels[n] = bytes.length;
      bytes.push(ops.JUMPDEST);
    },
    end(n) {
      labels[n] = bytes.length;
    },
  };
  build(a);
  for (const [i, n] of refs) {
    if (labels[n] === undefined) throw Error("Missing label");
    bytes[i] = labels[n] >> 8;
    bytes[i + 1] = labels[n] & 255;
  }
  return toHex(Uint8Array.from(bytes));
}
export const PREFIX = assemble(({ op, push, ref, label, end }) => {
  const requireTrue = () => {
    op("ISZERO");
    ref("fail");
    op("JUMPI");
  };
  const tx = (n) => {
    push(n);
    op("TXPARAM");
  };
  const frame = (n) => {
    push(n);
    tx(10);
    op("FRAMEPARAM");
  };
  // Ignore ordinary callers before using frame-only opcodes.
  op("CALLER");
  push(170);
  op("EQ");
  ref("entry");
  op("JUMPI");
  op("CALLER");
  op("ADDRESS");
  op("EQ");
  ref("entry");
  op("JUMPI");
  op("STOP");
  label("entry");
  tx(0);
  push(6);
  op("EQ");
  requireTrue();
  tx(2);
  op("ADDRESS");
  op("EQ");
  requireTrue();
  frame(0);
  op("ADDRESS");
  op("EQ");
  requireTrue();
  frame(2);
  push(1);
  op("EQ");
  ref("verify");
  op("JUMPI");
  frame(2);
  push(2);
  op("EQ");
  ref("send");
  op("JUMPI");
  op("STOP");
  label("verify");
  op("CALLER");
  push(170);
  op("EQ");
  requireTrue();
  op("CALLDATASIZE");
  push(82);
  op("EQ");
  requireTrue();
  push(82);
  push(0);
  push(0);
  op("CALLDATACOPY");
  // Immutable commitment binds 0x2828 || publicKey40 || zero40. The zero
  // message resolves to this transaction's 40-byte SHAKE256 signature hash.
  push(82);
  push(0);
  op("KECCAK");
  push(128);
  op("MSTORE");
  push(32);
  ref("metadata");
  push(96);
  op("CODECOPY");
  push(96);
  op("MLOAD");
  push(128);
  op("MLOAD");
  op("EQ");
  requireTrue();
  push(82);
  push(0);
  push(0x81a3);
  op("HASCLAIM");
  requireTrue();
  frame(6);
  push(0);
  push(0);
  op("APPROVE");
  label("send");
  op("CALLER");
  op("ADDRESS");
  op("EQ");
  requireTrue();
  op("CALLDATASIZE");
  push(52);
  op("EQ");
  requireTrue();
  push(0);
  push(0);
  push(0);
  push(0);
  push(20);
  op("CALLDATALOAD");
  push(0);
  op("CALLDATALOAD");
  push(96);
  op("SHR");
  op("GAS");
  op("CALL");
  requireTrue();
  op("STOP");
  label("fail");
  push(0);
  push(0);
  op("REVERT");
  end("metadata");
});
export function claim(publicKey) {
  if (!/^0x[0-9a-f]{80}$/i.test(publicKey) || /^0x0+$/i.test(publicKey))
    throw Error("Expected a nonzero 40-byte public key");
  return concatHex(["0x2828", publicKey, "0x" + "00".repeat(40)]);
}
export function counterfactual(secret, publicKey) {
  const commitment = keccak256(claim(publicKey));
  const runtime = concatHex([PREFIX, commitment]);
  const length = (runtime.length - 2) / 2;
  const initCode = concatHex([
    "0x61",
    toHex(length, { size: 2 }),
    "0x61000f60003961",
    toHex(length, { size: 2 }),
    "0x6000f3",
    runtime,
  ]);
  const salt = keccak256(concatHex([toHex("GHOST/devnet-1/salt/v1"), secret]));
  return {
    address: getCreate2Address({ from: FACTORY, salt, bytecode: initCode }),
    salt,
    initCode,
    runtime,
  };
}
