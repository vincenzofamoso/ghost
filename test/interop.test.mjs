import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  identity,
  destroy,
  parseMeta,
  generateOutput,
  scanOutput,
} from "../src/stealth.mjs";
import { SCHEME_3 } from "erc8441-ts";
import {
  GHOST_PROFILE,
  REFERENCE_PROFILE,
  PROFILES,
  backupProfile,
  requireEvidenceContext,
} from "../src/interop-profiles.mjs";
import {
  checkDerivationCase,
  checkFrameCase,
  parseInteropMeta,
  runtimeHashes,
  normalizeGhostEvidence,
  verifyInteropReceipt,
} from "../src/interop.mjs";

const load = async (name) =>
  JSON.parse(
    await readFile(new URL(`fixtures/interop/${name}.json`, import.meta.url)),
  );
const derivation = await load("derivation"),
  frames = await load("frames"),
  receipts = await load("receipts");
const p = PROFILES[REFERENCE_PROFILE];
const context = {
  profile: p.id,
  network: p.network,
  provenance: p.provenance,
  chainId: p.chainId,
};

test("reference vectors are byte-for-byte pinned to the reviewed upstream commit", async () => {
  const manifest = await load("SOURCE");
  assert.equal(manifest.revision, "339b51f6cd1e332f171da11ed0a9d6c23667f0f6");
  for (const [file, sha] of Object.entries(manifest.files))
    assert.equal(
      createHash("sha256")
        .update(
          await readFile(new URL(`fixtures/interop/${file}`, import.meta.url)),
        )
        .digest("hex"),
      sha,
    );
});
for (const c of derivation.cases)
  test(`reference derivation: ${c.id}`, async () => {
    assert.equal((await checkDerivationCase(c)).ok, true);
  });
for (const c of frames.cases)
  test(`reference frame adapter: ${c.id}`, () => {
    assert.equal(checkFrameCase(c).ok, true);
  });
for (const c of receipts.cases)
  test(`reference receipt adapter: ${c.id}`, async () => {
    const result = await verifyInteropReceipt(
      { ...context, receipt: c.receipt },
      {
        ...context,
        receipt: {
          ...receipts.expect_defaults,
          ...c.expect,
          seen: c.seen ?? [],
        },
      },
      c.runtime_hex ?? receipts.runtime.hex,
    );
    assert.equal(result.ok, c.expected.verdict === "accept");
    assert.equal(result.code, c.expected.reason);
    if (c.expected.frame !== undefined)
      assert.equal(result.frame, c.expected.frame);
  });

test("explicit profiles reject mixed schemes, suites, lengths and backup tags without changing GHOST derivation", async () => {
  const seed = new Uint8Array(32).fill(61),
    owner = await identity(seed);
  try {
    const meta = owner.meta,
      output = generateOutput(meta);
    const input = {
      profile: GHOST_PROFILE,
      schemeId: PROFILES[GHOST_PROFILE].schemeId,
      suite: "ML-KEM-768",
      meta,
    };
    assert.equal(parseInteropMeta(input).base.length, 1250);
    for (const patch of [
      { profile: "unknown" },
      { schemeId: 3 },
      { suite: "ML-KEM-1024" },
      { meta: meta.slice(0, -2) },
      { profile: REFERENCE_PROFILE, schemeId: 3, suite: "ML-KEM-1024" },
    ])
      assert.throws(() => parseInteropMeta({ ...input, ...patch }));
    assert.throws(
      () => parseInteropMeta({ ...input, meta: meta.slice(0, -2) + "03" }),
      /bad_mode/,
    );
    assert.throws(
      () =>
        parseInteropMeta({
          ...input,
          meta: meta.slice(0, 2502) + "00".repeat(20) + meta.slice(2542),
        }),
      /unsupported_account/,
    );
    assert.equal(SCHEME_3.kem.name, "ML-KEM-768");
    assert.equal(parseMeta(meta).base.length, 1250);
    const payload = { accountVersion: "ghost-pqsab-experimental-v3" };
    assert.equal(backupProfile(payload), GHOST_PROFILE);
    assert.equal(
      backupProfile({ ...payload, profile: GHOST_PROFILE }),
      GHOST_PROFILE,
    );
    for (const profile of [REFERENCE_PROFILE, "unknown", null])
      assert.throws(() => backupProfile({ ...payload, profile }));
    const restored = await identity(seed);
    try {
      assert.equal(restored.meta, meta);
      assert.equal(
        scanOutput(restored, output.envelope).address,
        output.address,
      );
    } finally {
      destroy(restored);
    }
  } finally {
    destroy(owner);
  }
});

test("same chain ID cannot promote a synthetic receipt into measured GHOST evidence", async () => {
  const receipt = receipts.cases[0].receipt;
  assert.equal(receipt.chain_id, PROFILES[GHOST_PROFILE].chainId);
  for (const patch of [
    { profile: GHOST_PROFILE },
    { network: "hegota-devnet-0" },
    { provenance: "measured" },
    { profile: "unknown" },
  ]) {
    assert.throws(() => requireEvidenceContext({ ...context, ...patch }));
    await assert.rejects(
      verifyInteropReceipt(
        { ...context, ...patch, receipt },
        { ...context, receipt: receipts.expect_defaults },
        receipts.runtime.hex,
      ),
    );
  }
  await assert.rejects(
    verifyInteropReceipt(
      { ...context, receipt },
      {
        profile: GHOST_PROFILE,
        network: "hegota-devnet-0",
        provenance: "measured",
        chainId: context.chainId,
        receipt: receipts.expect_defaults,
      },
      receipts.runtime.hex,
    ),
  );
});

test("measured GHOST receipt keeps runtime hashes, transfer evidence and provenance separate from model receipts", async () => {
  const evidence = JSON.parse(
    await readFile(
      new URL("../public/data/ghost-roundtrip.json", import.meta.url),
    ),
  );
  const raw = JSON.parse(
    await readFile(
      new URL("fixtures/ghost-roundtrip-receipt.json", import.meta.url),
    ),
  );
  const code = await load("ghost-measured-runtime");
  const tx = { ...code, hash: code.transactionHash };
  const normalized = await normalizeGhostEvidence(
    evidence,
    raw,
    code.runtime,
    tx,
  );
  const hashes = await runtimeHashes(code.runtime);
  assert.equal(hashes.keccak256, evidence.account.runtimeCodeHash);
  assert.notEqual(hashes.sha256, hashes.keccak256);
  const expect = {
    ...normalized,
    receipt: {
      chain_id: evidence.chainId,
      account: evidence.sender.toLowerCase(),
      recipient: evidence.destination.toLowerCase(),
      amount: evidence.spend.amountWei,
      runtime_size: 317,
      runtime_sha256: hashes.sha256,
      runtime_keccak256: hashes.keccak256,
    },
  };
  assert.equal(
    (await verifyInteropReceipt(normalized, expect, code.runtime)).ok,
    true,
  );
  assert.equal(normalized.provenance, "measured");
  const noOp = structuredClone(raw);
  noOp.frameReceipts.at(-1).logs = [];
  await assert.rejects(
    normalizeGhostEvidence(evidence, noOp, code.runtime, tx),
    /transfer evidence/,
  );
  await assert.rejects(
    normalizeGhostEvidence(
      { ...evidence, provenance: "synthetic" },
      raw,
      code.runtime,
      tx,
    ),
    /provenance/,
  );
  await assert.rejects(
    normalizeGhostEvidence(evidence, raw, receipts.runtime.hex, tx),
    /runtime/,
  );
  const wrongHash = {
    ...expect,
    receipt: { ...expect.receipt, runtime_sha256: hashes.keccak256 },
  };
  assert.equal(
    (await verifyInteropReceipt(normalized, wrongHash, code.runtime)).code,
    "runtime_hash_mismatch",
  );
});
