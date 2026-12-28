import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTransaction,
  isWalletPage,
  pageOrigin,
  validateRead,
} from "../src/policy.mjs";
import { IdleLock } from "../src/idle.mjs";
const a = "0x0000000000000000000000000000000000001234";
test("transaction validation refuses account switching, hidden fields, wrong chain and oversized values", () => {
  for (const tx of [
    { to: a, chainId: "0x1" },
    { to: a, from: "0x0000000000000000000000000000000000009999" },
    { to: a, value: "0x2386f26fc10001" },
    { to: a, nonce: "0x0" },
    { to: a, data: "0x1" },
    { to: a, value: 1 },
    { to: a, gasPrice: "0x1" },
  ])
    assert.throws(() => normalizeTransaction(tx, a));
  assert.equal(normalizeTransaction({ to: a, value: "0x1" }, a).value, 1n);
});
test("only extension wallet pages can reach privileged actions; origin comes from Chrome", () => {
  const runtime = { id: "abc", getURL: (p) => "chrome-extension://abc/" + p };
  assert.ok(
    isWalletPage(
      { id: "abc", url: runtime.getURL("wallet.html") + "?approval=fixture" },
      runtime,
    ),
  );
  assert.ok(
    !isWalletPage(
      { id: "abc", url: "https://example.com/wallet.html" },
      runtime,
    ),
  );
  assert.equal(
    pageOrigin({
      tab: { id: 1 },
      frameId: 0,
      url: "https://example.com/path",
      origin: "https://forged.example",
    }),
    "https://example.com",
  );
  assert.throws(() =>
    pageOrigin({ tab: { id: 1 }, frameId: 1, url: "https://example.com" }),
  );
});
test("RPC read allowlist blocks state overrides and write methods", () => {
  assert.throws(() => validateRead("eth_sendRawTransaction", ["0x"]));
  assert.throws(() => validateRead("eth_call", [{ to: a }, "latest", {}]));
  assert.throws(() => validateRead("eth_getBalance", ["bad"]));
  assert.deepEqual(validateRead("eth_getBalance", [a, "latest"]), [
    a,
    "latest",
  ]);
});
test("idle deadline is replaced on activity and cancelled on lock", () => {
  const timers = new Map();
  let n = 0,
    locked = 0,
    now = 100;
  const idle = new IdleLock(() => locked++, 50, {
    now: () => now,
    schedule: (fn) => {
      timers.set(++n, fn);
      return n;
    },
    cancel: (id) => timers.delete(id),
  });
  idle.touch();
  now = 120;
  idle.touch();
  assert.equal(timers.size, 1);
  assert.equal(idle.deadline, 170);
  timers.get(n)();
  assert.equal(locked, 1);
  idle.stop();
  assert.equal(timers.size, 0);
  assert.equal(idle.deadline, 0);
});
