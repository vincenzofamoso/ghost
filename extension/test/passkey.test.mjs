import test from "node:test";
import assert from "node:assert/strict";
import {
  PASSKEY_SCHEMA,
  openPassword,
  sealPassword,
  validRecord,
} from "../src/passkey.mjs";

const prf = () => crypto.getRandomValues(new Uint8Array(32));
const ID = "AbCdEfGhIjKlMnOpQrStUv";

test("a passkey PRF secret wraps and unwraps the wallet password", async () => {
  const secret = prf(),
    salt = prf();
  const r = await sealPassword(secret, "fixture password only", ID, salt, 1000);
  assert.equal(r.schema, PASSKEY_SCHEMA);
  assert.ok(validRecord(r));
  assert.ok(!JSON.stringify(r).includes("fixture password"));
  assert.equal(await openPassword(secret, r), "fixture password only");
});

test("another passkey or a tampered record cannot unwrap the password", async () => {
  const r = await sealPassword(prf(), "fixture password only", ID, prf(), 1000);
  await assert.rejects(openPassword(prf(), r), /cannot unlock GHOST/);
  const flipped =
    r.ciphertext.slice(0, -2) + (r.ciphertext.endsWith("0") ? "1" : "0");
  await assert.rejects(
    openPassword(prf(), { ...r, ciphertext: flipped }),
    /cannot unlock/,
  );
});

test("passkey records are validated strictly", async () => {
  const r = await sealPassword(prf(), "fixture password only", ID, prf(), 1000);
  assert.equal(validRecord({ ...r, extra: 1 }), false);
  assert.equal(validRecord({ ...r, schema: "other" }), false);
  assert.equal(validRecord({ ...r, prfSalt: "0x12" }), false);
  assert.equal(
    validRecord({ ...r, credentialId: "has spaces in it!!" }),
    false,
  );
  await assert.rejects(openPassword(new Uint8Array(16), r), /PRF secret/);
});
