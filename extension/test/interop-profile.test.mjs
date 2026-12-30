import test from "node:test";
import assert from "node:assert/strict";
import { VaultEngine } from "../src/vault-engine.mjs";
import { seal, unseal } from "../src/core/vault.mjs";
import {
  GHOST_PROFILE,
  REFERENCE_PROFILE,
} from "../src/core/interop-profiles.mjs";

test("legacy extension backups retain identity; mixed-profile restores preserve the open wallet", async () => {
  const password = "public fixture passphrase only";
  const mnemonic =
    "test test test test test test test test test test test junk";
  let envelope;
  const engine = new VaultEngine({
    persist: async (value) => {
      envelope = value;
    },
  });
  await engine.create(password, mnemonic);
  try {
    const original = engine.summary();
    const payload = await unseal(envelope, password);
    assert.equal(payload.profile, GHOST_PROFILE);
    delete payload.profile;
    await engine.unlock(await seal(payload, password), password);
    assert.equal(engine.summary().meta, original.meta);
    assert.equal(engine.summary().address, original.address);
    for (const profile of [REFERENCE_PROFILE, "unknown", null]) {
      await assert.rejects(
        engine.unlock(await seal({ ...payload, profile }, password), password),
        /profile/,
      );
      assert.equal(engine.summary().meta, original.meta);
      assert.equal(engine.summary().address, original.address);
    }
  } finally {
    engine.lock();
  }
});
