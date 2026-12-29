import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SESSION_MS,
  unlockDelay,
  nextUnlockState,
  waitMessage,
  lockDeadline,
} from "../src/session.mjs";

test("the first three wrong passwords cost nothing, then the wait doubles to a cap", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 10, 40].map(unlockDelay),
    [0, 0, 0, 5000, 10000, 20000, 40000, 300000, 300000],
  );
  assert.equal(unlockDelay(-1), 0);
  assert.equal(unlockDelay("9"), 0);
});

test("a correct password clears the failure count", () => {
  let s = { failures: 0, blockedUntil: 0 };
  for (let i = 0; i < 4; i++) s = nextUnlockState(s, false, 1000);
  assert.deepEqual(s, { failures: 4, blockedUntil: 11000 });
  assert.deepEqual(nextUnlockState(s, true, 2000), {
    failures: 0,
    blockedUntil: 0,
  });
  assert.equal(nextUnlockState(undefined, false, 0).failures, 1);
  assert.equal(nextUnlockState({ failures: "x" }, false, 0).failures, 1);
});

test("wait messages round up to whole seconds", () => {
  assert.match(waitMessage(4001), /in 5 seconds/);
  assert.match(waitMessage(1000), /in 1 second\./);
});

test("the session ends at the earlier of idle and the 12-hour cap", () => {
  assert.equal(MAX_SESSION_MS, 43200000);
  assert.equal(lockDeadline(5000, 9000), 5000);
  assert.equal(lockDeadline(9000, 5000), 5000);
  assert.equal(lockDeadline(0, 5000), 5000);
  assert.equal(lockDeadline(0, 0), 0);
});
