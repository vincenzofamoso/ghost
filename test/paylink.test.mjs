import test from "node:test";
import assert from "node:assert/strict";
import { keccak256 } from "viem";
import {
  metaFingerprint,
  paymentLink,
  parsePaymentHash,
} from "../src/paylink.mjs";
import { identityFingerprint } from "../extension/src/identity.mjs";

const meta = "0x" + "ab".repeat(1303);

test("site and extension show the same fingerprint", () => {
  const f = metaFingerprint(meta);
  assert.equal(f, identityFingerprint(meta));
  assert.equal(
    f.replaceAll(" · ", ""),
    keccak256(meta).slice(2, 18).toUpperCase(),
  );
  assert.equal(metaFingerprint(meta.toUpperCase().replace("0X", "0x")), f);
});

test("fingerprint requires a full 1,303-byte meta-address", () => {
  for (const bad of [
    null,
    "",
    "0x",
    meta.slice(0, -2),
    meta + "00",
    "0x" + "zz".repeat(1303),
  ])
    assert.equal(metaFingerprint(bad), null);
});

test("payment links round-trip through the URL fragment", () => {
  const link = paymentLink(meta);
  assert.ok(link.startsWith("https://ghostwallet.my/lab.html#pay=0x"));
  assert.equal(new URL(link).search, "");
  assert.equal(parsePaymentHash(new URL(link).hash), meta);
  assert.throws(() => paymentLink("0x1234"), /1,303-byte/);
});

test("malformed payment fragments are ignored", () => {
  for (const bad of [
    "",
    "#",
    "#pay=",
    "#pay=0x1234",
    "#receive",
    "#pay=" + meta + "&x=1",
  ])
    assert.equal(parsePaymentHash(bad), null);
});
