import { test } from "node:test";
import assert from "node:assert/strict";
import { hexToBytes, toHex, concatHex, keccak256 } from "viem";
import { initCode, RUNTIME_PREFIX, LEAN } from "../src/core/account.mjs";
// Small, gas-free execution model for the emitted instruction subset. This checks
// GHOST's branch/stack semantics; it is not an independent EIP-8141 client or gas measurement.
function execute({
  runtime,
  data = "0x",
  caller,
  sender = 0x1234n,
  address = 0x1234n,
  mode = 1,
  flags = 3,
  type = 6,
  claim = true,
  ecClaim = true,
  claimKey = "0x" + "77".repeat(32),
  resolvedTarget = address,
}) {
  caller ??= mode === 2 ? sender : 170n;
  const code = hexToBytes(runtime),
    calldata = hexToBytes(data),
    mem = new Uint8Array(2048),
    stack = [];
  let pc = 0,
    steps = 0;
  const pop = () => {
      if (!stack.length) throw Error("stack underflow");
      return stack.pop();
    },
    push = (x) => stack.push(BigInt(x)),
    bytes = (src, start, size) => {
      const out = new Uint8Array(size);
      out.set(src.slice(start, start + size));
      return out;
    };
  for (; pc < code.length && steps++ < 1000; ) {
    const op = code[pc++];
    if (op >= 0x60 && op <= 0x7f) {
      const n = op - 0x5f;
      push(BigInt(toHex(code.slice(pc, pc + n))));
      pc += n;
      continue;
    }
    switch (op) {
      case 0:
        return { effect: "none" };
      case 0x14:
        push(pop() === pop() ? 1 : 0);
        break;
      case 0x15:
        push(pop() === 0n ? 1 : 0);
        break;
      case 0x1c: {
        const shift = pop(),
          n = pop();
        push(n >> shift);
        break;
      }
      case 0x20: {
        const off = Number(pop()),
          len = Number(pop());
        push(BigInt(keccak256(mem.slice(off, off + len))));
        break;
      }
      case 0x30:
        push(address);
        break;
      case 0x33:
        push(caller);
        break;
      case 0x35: {
        const off = Number(pop());
        push(BigInt(toHex(bytes(calldata, off, 32))));
        break;
      }
      case 0x36:
        push(calldata.length);
        break;
      case 0x37: {
        const off = Number(pop()),
          src = Number(pop()),
          len = Number(pop());
        mem.set(bytes(calldata, src, len), off);
        break;
      }
      case 0x39: {
        const off = Number(pop()),
          src = Number(pop()),
          len = Number(pop());
        mem.set(bytes(code, src, len), off);
        break;
      }
      case 0x51: {
        const off = Number(pop());
        push(BigInt(toHex(mem.slice(off, off + 32))));
        break;
      }
      case 0x52: {
        const off = Number(pop()),
          value = pop();
        mem.set(hexToBytes(toHex(value, { size: 32 })), off);
        break;
      }
      case 0x56:
        pc = Number(pop());
        break;
      case 0x57: {
        const to = Number(pop()),
          condition = pop();
        if (condition) pc = to;
        break;
      }
      case 0x5f:
        push(0);
        break;
      case 0x5a:
        push(100000);
        break;
      case 0x5b:
        break;
      case 0xb0: {
        const p = pop();
        if (p === 0n) push(type);
        else if (p === 2n) push(sender);
        else if (p === 8n) push(99);
        else if (p === 10n) push(2);
        else throw Error("unexpected TXPARAM");
        break;
      }
      case 0xb3: {
        pop();
        const p = pop();
        push(
          p === 0n ? resolvedTarget : p === 2n ? mode : p === 6n ? flags : 0,
        );
        break;
      }
      case 0xb4: {
        const verifier = pop(),
          key = pop(),
          msg = pop();
        push(
          msg === 99n &&
            (verifier === 0x81a3n
              ? claim && key === BigInt(claimKey)
              : verifier === 0x81a1n && ecClaim && key === 0x9876n)
            ? 1
            : 0,
        );
        break;
      }
      case 0xaa: {
        pop();
        pop();
        return { effect: "approve", scope: pop() };
      }
      case 0xf1: {
        pop();
        const to = pop(),
          value = pop();
        pop();
        pop();
        pop();
        pop();
        push(1);
        return { effect: "call", to, value };
      }
      case 0xfd:
        throw Error("revert");
      default:
        throw Error("unexpected opcode " + op.toString(16));
    }
  }
  throw Error("did not halt");
}
const run = execute;
const claimKey = "0x" + "77".repeat(32),
  keyId = keccak256(concatHex([LEAN, claimKey])),
  metadata = concatHex([keyId, "0x01", "0x" + "00".repeat(20)]),
  runtime = concatHex([RUNTIME_PREFIX, metadata]),
  data = concatHex([LEAN, claimKey]);
test("experimental account requires bound PQ claim and exact verifier/key before approval", () => {
  assert.deepEqual(run({ runtime, data, claimKey }), {
    effect: "approve",
    scope: 3n,
  });
  assert.throws(() => run({ runtime, data, claimKey, claim: false }), /revert/);
  assert.throws(
    () =>
      run({
        runtime,
        data: concatHex([LEAN, "0x" + "88".repeat(32)]),
        claimKey,
      }),
    /revert/,
  );
  assert.throws(() => run({ runtime, data: data + "00", claimKey }), /revert/);
  assert.throws(() => run({ runtime, data, claimKey, sender: 22n }), /revert/);
  assert.throws(
    () => run({ runtime, data, claimKey, resolvedTarget: 22n }),
    /revert/,
  );
  assert.throws(() => run({ runtime, data, claimKey, type: 2 }), /revert/);
  assert.deepEqual(run({ runtime, data, caller: 44n }), { effect: "none" });
  assert.throws(() => run({ runtime, data, caller: 0x1234n }), /revert/);
});
test("AND policy requires the one-time secp claim as well as the PQ claim", () => {
  const runtime = concatHex([
    RUNTIME_PREFIX,
    keyId,
    "0x02",
    toHex(0x9876, { size: 20 }),
  ]);
  assert.deepEqual(run({ runtime, data, claimKey }), {
    effect: "approve",
    scope: 3n,
  });
  assert.throws(
    () => run({ runtime, data, claimKey, ecClaim: false }),
    /revert/,
  );
  assert.throws(() => run({ runtime, data, claimKey, claim: false }), /revert/);
});
test("native transfer executes only in sender context and binds the exact packed destination and amount", () => {
  const transfer = concatHex([
    toHex(0x5555, { size: 20 }),
    toHex(123n, { size: 32 }),
  ]);
  assert.deepEqual(run({ runtime, data: transfer, mode: 2 }), {
    effect: "call",
    to: 0x5555n,
    value: 123n,
  });
  assert.throws(() => run({ runtime, data: transfer, mode: 2, caller: 170n }), /revert/);
  assert.deepEqual(run({ runtime, data: transfer, mode: 0 }), {
    effect: "none",
  });
  assert.throws(
    () => run({ runtime, data: transfer + "00", mode: 2 }),
    /revert/,
  );
  assert.throws(
    () => run({ runtime, data: transfer, mode: 2, sender: 33n, caller: 0x1234n }),
    /revert/,
  );
});
