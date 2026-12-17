import { concatHex, getCreate2Address, keccak256, toHex } from "viem";
export const FACTORY = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
export const FACTORY_CODE_HASH =
  "0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989";
export const LEAN = "0x00000000000000000000000000000000000081A3";
export const SECP = "0x00000000000000000000000000000000000081A1";
// Original, experimental GHOST bytecode. Not the draft's still-TBD reference account.
// Construction appends key_id (32), mode (1), ec_addr (20) to the fixed runtime.
const ops = {
  STOP: 0x00,
  EQ: 0x14,
  ISZERO: 0x15,
  AND: 0x16,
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
  DUP1: 0x80,
  SWAP1: 0x90,
  CALL: 0xf1,
  RETURN: 0xf3,
  REVERT: 0xfd,
  TXPARAM: 0xb0,
  FRAMEPARAM: 0xb3,
  HASCLAIM: 0xb4,
  APPROVE: 0xaa,
};
function assemble(build) {
  let bytes = [],
    labels = {},
    refs = [];
  const a = {
    op: (n) => bytes.push(ops[n]),
    push: (n, size) => {
      if (BigInt(n) === 0n && size === undefined) {
        bytes.push(ops.PUSH0);
        return;
      }
      let h = BigInt(n).toString(16);
      size ??= Math.max(1, Math.ceil(h.length / 2));
      bytes.push(0x5f + size, ...Bufferless(h.padStart(size * 2, "0")));
    },
    label: (n) => {
      labels[n] = bytes.length;
      bytes.push(ops.JUMPDEST);
    },
    ref: (n) => {
      bytes.push(0x61, 0, 0);
      refs.push([bytes.length - 2, n]);
    },
    end: (n) => {
      labels[n] = bytes.length;
    },
  };
  build(a);
  for (const [i, n] of refs) {
    if (labels[n] === undefined) throw Error("Unknown label " + n);
    bytes[i] = labels[n] >> 8;
    bytes[i + 1] = labels[n] & 255;
  }
  return toHex(Uint8Array.from(bytes));
}
const Bufferless = (h) => h.match(/../g).map((x) => parseInt(x, 16));
export const RUNTIME_PREFIX = assemble((a) => {
  const { op, push, label, ref, end } = a;
  const jump = (n) => {
    ref(n);
    op("JUMP");
  };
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
  // VERIFY calls originate at ENTRY_POINT; SENDER calls originate at sender.
  // Ordinary external calls return without effect.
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
  push(52);
  op("EQ");
  requireTrue();
  push(52);
  push(0);
  push(0);
  op("CALLDATACOPY");
  push(52);
  push(0);
  op("KECCAK");
  push(0x80);
  op("MSTORE");
  push(32);
  ref("metadata");
  push(0);
  op("CODECOPY");
  push(0);
  op("MLOAD");
  push(0x80);
  op("MLOAD");
  op("EQ");
  requireTrue();
  // Bind the claim to this entire transaction, never an unrelated explicit message.
  tx(8);
  push(20);
  op("CALLDATALOAD");
  push(0);
  op("CALLDATALOAD");
  push(96);
  op("SHR");
  push(0x81a3);
  op("EQ");
  requireTrue();
  push(0x81a3);
  op("HASCLAIM");
  requireTrue();
  // Copy all immutable metadata into memory; the mode byte follows key_id.
  push(53);
  ref("metadata");
  push(0xc0);
  op("CODECOPY");
  push(0xe0);
  op("MLOAD");
  push(248);
  op("SHR");
  push(2);
  op("EQ");
  ref("and");
  op("JUMPI");
  push(0xe0);
  op("MLOAD");
  push(248);
  op("SHR");
  push(1);
  op("EQ");
  requireTrue();
  jump("approve");
  label("and");
  tx(8);
  push(0xe1);
  op("MLOAD");
  push(96);
  op("SHR");
  push(0x81a1);
  op("HASCLAIM");
  requireTrue();
  label("approve");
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
  // Single native-ETH call, packed target (20) || amount (32). No arbitrary calldata.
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
const runtimeBytes = (RUNTIME_PREFIX.length - 2) / 2 + 53;
export const ACCOUNT_INITCODE_PREFIX = concatHex([
  "0x61",
  toHex(runtimeBytes, { size: 2 }),
  "0x61000f60003961",
  toHex(runtimeBytes, { size: 2 }),
  "0x6000f3",
  RUNTIME_PREFIX,
]);
export function initCode(keyId, mode, ecAddress) {
  if (
    !/^0x[0-9a-f]{64}$/i.test(keyId) ||
    ![1, 2].includes(mode) ||
    !/^0x[0-9a-f]{40}$/i.test(ecAddress)
  )
    throw Error("Invalid account commitment");
  return concatHex([
    ACCOUNT_INITCODE_PREFIX,
    keyId,
    toHex(mode, { size: 1 }),
    mode === 1 ? "0x" + "00".repeat(20) : ecAddress,
  ]);
}
export function counterfactual(ss, keyId, mode, ecAddress) {
  const salt = keccak256(concatHex([toHex("PQSAB/salt/v1"), ss]));
  const code = initCode(keyId, mode, ecAddress);
  return {
    address: getCreate2Address({ from: FACTORY, salt, bytecode: code }),
    salt,
    initCode: code,
    runtime: concatHex([
      RUNTIME_PREFIX,
      keyId,
      toHex(mode, { size: 1 }),
      mode === 1 ? "0x" + "00".repeat(20) : ecAddress,
    ]),
  };
}
export const ACCOUNT_VERSION = "ghost-pqsab-experimental-v3";
