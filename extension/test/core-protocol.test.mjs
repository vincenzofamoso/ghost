import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { verify } from "@hypertree/core";
import {
  hexToBytes,
  keccak256,
  concatHex,
  toHex,
  recoverAddress,
  getAddress,
} from "viem";
import {
  identity,
  generateOutput,
  scanOutput,
  parseMeta,
  signPlan,
  destroy,
} from "../src/core/stealth.mjs";
import {
  signatureHash,
  transactionHash,
  makePlan,
  assessReceipt,
  encodeFrameTransaction,
  DEVNET_ID,
} from "../src/core/frames.mjs";
import { seal, unseal } from "../src/core/vault.mjs";
import {
  initCode,
  ACCOUNT_INITCODE_PREFIX,
  RUNTIME_PREFIX,
} from "../src/core/account.mjs";
const dest = "0x" + "11".repeat(20);
test("matches the published devnet transaction hash and leanSPHINCS signature", async () => {
  const x = JSON.parse(
    await readFile(new URL("./fixtures/upstream-frame.json", import.meta.url)),
  );
  const tx = {
    ...x,
    chainId: Number(BigInt(x.chainId)),
    frames: x.frames.map((f) => ({ ...f, mode: Number(BigInt(f.mode)) })),
  };
  assert.equal(transactionHash(tx), x.hash);
  const input = hexToBytes(x.frames[0].data),
    message = new Uint8Array(36);
  message.set(hexToBytes(signatureHash(tx)));
  assert.equal(
    await verify(input.slice(64, 100), message, input.slice(100)),
    true,
  );
  message[0] ^= 1;
  assert.equal(
    await verify(input.slice(64, 100), message, input.slice(100)),
    false,
  );
});
test("fresh counterfactual addresses are discoverable only with the correct identity and full envelope", async () => {
  const owner = await identity(new Uint8Array(32).fill(31)),
    other = await identity(new Uint8Array(32).fill(32));
  try {
    const a = generateOutput(owner.meta),
      b = generateOutput(owner.meta);
    assert.notEqual(a.address, b.address);
    assert.equal((owner.meta.length - 2) / 2, 1303);
    assert.equal(scanOutput(owner, a.envelope).address, a.address);
    assert.equal(scanOutput(other, a.envelope), null);
    assert.equal(scanOutput(owner, { ...a.envelope, accountVersion: undefined }), null);
    assert.equal(scanOutput(owner, { ...a.envelope, accountVersion: "ghost-pqsab-experimental-v1" }), null);
    assert.equal(
      scanOutput(owner, { ...a.envelope, stealthAddress: dest }),
      null,
    );
    assert.equal(
      scanOutput(owner, {
        ...a.envelope,
        metadata: toHex(parseInt(a.envelope.metadata.slice(2), 16) ^ 1, {
          size: 1,
        }),
      }),
      null,
    );
    assert.equal(scanOutput(owner, { ...a.envelope, schemeId: "3" }), null);
    assert.equal(scanOutput(owner, { ...a.envelope, chainId: 1 }), null);
    assert.equal(
      scanOutput(owner, { ...a.envelope, ephemeralPubKey: "0x" }),
      null,
    );
    assert.throws(() => parseMeta("0x"));
    assert.throws(() => parseMeta(owner.meta.slice(0, -2) + "03"));
    assert.equal(
      a.runtime,
      RUNTIME_PREFIX + owner.keyId.slice(2) + "01" + "00".repeat(20),
    );
    assert.equal(
      a.initCode,
      ACCOUNT_INITCODE_PREFIX + owner.keyId.slice(2) + "01" + "00".repeat(20),
    );
  } finally {
    destroy(owner);
    destroy(other);
  }
});
test("PQ-only and AND plans bind destination, fees, nonce, policy and fixed proof lengths", async () => {
  for (const mode of [1, 2]) {
    const owner = await identity(undefined, mode);
    try {
      const o = generateOutput(owner.meta),
        tx = makePlan(o, { destination: dest, amount: 100n, nonce: 7 }),
        hash = signatureHash(tx),
        signed = await signPlan(owner, o, tx);
      assert.equal(signed.signatureBytes, 5646);
      assert.equal(signatureHash(tx), hash);
      assert.equal(signed.raw, encodeFrameTransaction(tx));
      assert.equal((tx.frames[0].data.length - 2) / 2, 5746);
      assert.equal(tx.frames.length, mode === 1 ? 4 : 5);
      if (mode === 2) {
        assert.equal((tx.frames[1].data.length - 2) / 2, 129);
        const d = hexToBytes(tx.frames[1].data);
        assert.equal(
          await recoverAddress({
            hash,
            signature: {
              yParity: d[64],
              r: toHex(d.slice(65, 97)),
              s: toHex(d.slice(97, 129)),
            },
          }),
          getAddress(o.ecAddress),
        );
      }
      for (const changed of [
        { ...tx, nonce: 8n },
        { ...tx, maxFee: tx.maxFee + 1n },
        { ...tx, chainId: 31337 },
        { ...tx, frames: tx.frames.slice(0, -1) },
      ])
        assert.notEqual(signatureHash(changed), hash);
      assert.throws(() =>
        makePlan(o, { destination: dest, amount: 1, chainId: 1 }),
      );
      assert.throws(() => makePlan(o, { destination: dest, amount: 0 }));
      assert.throws(() =>
        makePlan(o, { destination: dest, amount: 10000000000000001n }),
      );
      assert.throws(() => makePlan(o, { destination: o.address, amount: 1 }));
      assert.throws(() =>
        makePlan(o, {
          destination: dest,
          amount: 1,
          maxFee: 5000000000000001n,
        }),
      );
    } finally {
      destroy(owner);
    }
  }
});
test("encrypted backups authenticate ciphertext and parameters without exposing seed text", async () => {
  const payload = {
      seed: "PRIVATE-SENTINEL",
      mode: 1,
      outputs: [],
      signatures: 0,
    },
    password = "a long test-only passphrase";
  const encrypted = await seal(payload, password);
  assert.ok(!JSON.stringify(encrypted).includes("PRIVATE-SENTINEL"));
  assert.deepEqual(await unseal(encrypted, password), payload);
  await assert.rejects(unseal(encrypted, "wrong passphrase here"));
  await assert.rejects(unseal({ ...encrypted, iterations: 1 }, password));
  await assert.rejects(seal(payload, "short"));
  const fullSession = {
    ...payload,
    outputs: Array.from({ length: 100 }, () => ({
      ephemeralPubKey: "0x" + "ab".repeat(1121),
    })),
  };
  const fullBackup = await seal(fullSession, password);
  assert.deepEqual(
    await unseal(fullBackup, password),
    fullSession,
    "a maximum-size session backup remains restorable",
  );
  const changed = {
    ...encrypted,
    ciphertext:
      encrypted.ciphertext.slice(0, -2) +
      (encrypted.ciphertext.endsWith("00") ? "01" : "00"),
  };
  await assert.rejects(unseal(changed, password));
});
test("frame receipts determine inclusion independently of top-level status", () => {
  assert.equal(assessReceipt(null).state, "pending");
  assert.equal(assessReceipt({ status: "0x1" }).state, "unknown");
  assert.equal(
    assessReceipt({
      status: "0x0",
      frameReceipts: [{ status: "0x1" }, { status: "0x1" }],
    }).state,
    "included",
  );
  assert.equal(
    assessReceipt({
      status: "0x1",
      frameReceipts: [{ status: "0x1" }, { status: "0x0" }],
    }).state,
    "failed",
  );
  assert.equal(
    assessReceipt({ frameReceipts: [{ status: "0x2" }] }).state,
    "failed",
  );
  assert.equal(
    assessReceipt({ frameReceipts: [{ status: "0xff" }] }).state,
    "unknown",
  );
  assert.equal(
    assessReceipt({ frameReceipts: [{ status: "0x1" }] }, undefined, 4).state,
    "unknown",
  );
  assert.throws(() => assessReceipt({ transactionHash: "0x123" }, "0x456"));
});
