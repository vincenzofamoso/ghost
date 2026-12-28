import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_LOCK_CHOICES,
  autoLockMinutes,
  autoLockMs,
} from "../src/config.mjs";
import { IdleLock } from "../src/idle.mjs";

test("auto-lock accepts only the offered times and defaults to five minutes", () => {
  assert.deepEqual(AUTO_LOCK_CHOICES, [1, 5, 15, 30]);
  for (const m of AUTO_LOCK_CHOICES) assert.equal(autoLockMs(m), m * 60000);
  for (const bad of [0, 2, 31, 60, -1, "15", null, undefined, 1.5])
    assert.equal(autoLockMinutes(bad), 5);
});

test("a changed auto-lock time applies to the next idle deadline", () => {
  let now = 1000,
    scheduled = [];
  const idle = new IdleLock(() => {}, autoLockMs(5), {
    now: () => now,
    schedule: (fn, ms) => scheduled.push(ms),
    cancel: () => {},
  });
  idle.touch();
  assert.equal(idle.deadline, 1000 + 300000);
  idle.ms = autoLockMs(30);
  idle.touch();
  assert.equal(idle.deadline, 1000 + 1800000);
  assert.deepEqual(scheduled, [300000, 1800000]);
});
