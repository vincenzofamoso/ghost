import { test } from "node:test";
import assert from "node:assert/strict";
import { hexToBytes, toHex, concatHex, keccak256 } from "viem";
import { initCode, RUNTIME_PREFIX, LEAN } from "../src/account.mjs";
import { execute } from "./helpers/account-vm.mjs";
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
  assert.throws(
    () => run({ runtime, data: transfer, mode: 2, caller: 170n }),
    /revert/,
  );
  assert.deepEqual(run({ runtime, data: transfer, mode: 0 }), {
    effect: "none",
  });
  assert.throws(
    () => run({ runtime, data: transfer + "00", mode: 2 }),
    /revert/,
  );
  assert.throws(
    () =>
      run({ runtime, data: transfer, mode: 2, sender: 33n, caller: 0x1234n }),
    /revert/,
  );
});
