import test from "node:test";
import assert from "node:assert/strict";
import { bytesToHex } from "viem";
import {
  KDF_ITERATIONS,
  LEGACY_KDF_ITERATIONS,
  needsKdfUpgrade,
  seal,
  unseal,
} from "../src/core/vault.mjs";
import { VaultEngine } from "../src/vault-engine.mjs";
import { CHAIN_HEX } from "../src/config.mjs";

// Public BIP-39 fixture, never use this phrase for funds.
const MNEMONIC = "test test test test test test test test test test test junk";
const PASSWORD = "fixture password only";

// Reproduces an envelope sealed by releases up to 0.3.3 (260,000 iterations).
async function legacySeal(payload, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const k = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: LEGACY_KDF_ITERATIONS,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const ct = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode("GHOST/research-backup/v1"),
    },
    k,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return {
    schema: "ghost/encrypted-research-backup/v1",
    kdf: "PBKDF2-SHA256",
    iterations: LEGACY_KDF_ITERATIONS,
    cipher: "AES-256-GCM",
    salt: bytesToHex(salt),
    iv: bytesToHex(iv),
    ciphertext: bytesToHex(new Uint8Array(ct)),
  };
}

test("new envelopes use the OWASP PBKDF2-SHA256 work factor", async () => {
  assert.equal(KDF_ITERATIONS, 600000);
  const e = await seal({ a: 1 }, PASSWORD);
  assert.equal(e.iterations, 600000);
  assert.equal(needsKdfUpgrade(e), false);
  assert.deepEqual(await unseal(e, PASSWORD), { a: 1 });
});

test("legacy 260,000-iteration envelopes still open and are flagged for upgrade", async () => {
  const legacy = await legacySeal({ b: 2 }, PASSWORD);
  assert.equal(needsKdfUpgrade(legacy), true);
  assert.deepEqual(await unseal(legacy, PASSWORD), { b: 2 });
  await assert.rejects(unseal(legacy, "wrong password here"), /could not/);
  await assert.rejects(unseal({ ...legacy, iterations: 100000 }, PASSWORD));
});

test("unlocking a legacy vault re-seals it once with the current work factor", async () => {
  const stored = [];
  const rpc = async (method) =>
    method === "eth_chainId"
      ? CHAIN_HEX
      : method === "eth_blockNumber"
        ? "0x10"
        : "0x0";
  const engine = new VaultEngine({
    rpc,
    persist: async (envelope) => stored.push(envelope),
  });
  await engine.create(PASSWORD, MNEMONIC);
  const payload = await unseal(stored.at(-1), PASSWORD);
  engine.lock();
  const legacy = await legacySeal(payload, PASSWORD);
  stored.length = 0;
  const summary = await engine.unlock(legacy, PASSWORD);
  assert.equal(summary.kdfUpgraded, true);
  assert.equal(summary.address, "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
  assert.equal(stored.length, 1);
  assert.equal(stored[0].iterations, 600000);
  assert.deepEqual(await unseal(stored[0], PASSWORD), payload);
  engine.lock();
  stored.length = 0;
  const again = await engine.unlock(await seal(payload, PASSWORD), PASSWORD);
  assert.equal(again.kdfUpgraded, false);
  assert.equal(stored.length, 0);
  engine.lock();
});
