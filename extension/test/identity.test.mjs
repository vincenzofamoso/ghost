import test from "node:test";
import assert from "node:assert/strict";
import { keccak256 } from "viem";
import {
  identityFingerprint,
  signingSlots,
  slotMessage,
  paymentLink,
} from "../src/identity.mjs";

const meta = "0x" + "02".repeat(1303);

test("fingerprint is a stable 64-bit keccak prefix in four groups", () => {
  const f = identityFingerprint(meta);
  assert.match(f, /^[0-9A-F]{4}( · [0-9A-F]{4}){3}$/);
  assert.equal(
    f.replaceAll(" · ", ""),
    keccak256(meta).slice(2, 18).toUpperCase(),
  );
  assert.equal(identityFingerprint(meta.toUpperCase().replace("0X", "0x")), f);
});

test("a single changed byte changes the fingerprint", () => {
  const other = meta.slice(0, -2) + "03";
  assert.notEqual(identityFingerprint(other), identityFingerprint(meta));
});

test("fingerprint rejects non-hex identities", () => {
  for (const bad of [null, "", "0x", "hello", 42])
    assert.throws(() => identityFingerprint(bad), /Unsupported/);
});

test("signing slots move through ok, warn, critical and full", () => {
  assert.equal(signingSlots(0).level, "ok");
  assert.equal(signingSlots(79).level, "ok");
  assert.equal(signingSlots(80).level, "warn");
  assert.equal(signingSlots(95).level, "critical");
  const full = signingSlots(100);
  assert.deepEqual([full.level, full.left, full.percent], ["full", 0, 100]);
  assert.match(slotMessage(full), /cannot sign new stealth spends/);
  assert.match(slotMessage(signingSlots(99)), /^1 signing slot left/);
  assert.match(slotMessage(signingSlots(85)), /^15 signing slots left/);
});

test("signing usage outside the identity range is rejected", () => {
  for (const bad of [-1, 101, 1.5, NaN, "3"])
    assert.throws(() => signingSlots(bad), /Unsupported/);
});

test("payment link carries the identity only in the fragment", () => {
  const link = new URL(paymentLink(meta));
  assert.equal(link.origin + link.pathname, "https://ghostwallet.my/lab.html");
  assert.equal(link.search, "");
  assert.equal(link.hash, "#pay=" + meta);
  assert.throws(() => paymentLink("0x02"), /Unsupported/);
});
