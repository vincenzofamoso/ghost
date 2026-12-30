// Offline interoperability only. No RPC, signing, backup migration or broadcast.
// Key-derivation framing follows Sirius's MIT fixture at 339b51f; see
// test/fixtures/interop/LICENSE and docs/interoperability.md.
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { expand } from "@noble/hashes/hkdf.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import {
  ML_KEM_1024,
  defineSuite,
  decodeMetaAddress,
  hybridCombine,
  deriveStealthAddress,
  viewTag,
} from "erc8441-ts";
import {
  bytesToHex,
  hexToBytes,
  concatHex,
  getCreate2Address,
  keccak256,
  toHex,
} from "viem";
import {
  GHOST_PROFILE,
  REFERENCE_PROFILE,
  requireProfile,
  requireEvidenceContext,
} from "./interop-profiles.mjs";
import { fields } from "./frames.mjs";
import { toRlp } from "viem";
import { hasNativeTransfer } from "./network.mjs";
import { LEAN } from "./account.mjs";

const enc = new TextEncoder();
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const unhex = (h) => {
  if (typeof h !== "string" || !/^0x(?:[0-9a-f]{2})*$/i.test(h))
    throw Error("Malformed hex");
  return hexToBytes(h);
};
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const suite = defineSuite({
  schemeId: 3,
  name: "Sirius fixture 339b51f (not registered)",
  kem: ML_KEM_1024,
  combinerDomain: "pq-stealth/hybrid-payment/v1",
});
// Deliberately NOT registerSuite(): the wallet's historical scheme 3 stays 768.
export class InteropError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const reject = (code) => {
  throw new InteropError(code);
};

export function parseInteropMeta({ profile, schemeId, suite: name, meta }) {
  const p = requireProfile(profile);
  if (String(schemeId) !== p.schemeId) reject("wrong_scheme");
  if (name !== p.suite) reject("suite_mismatch");
  const b = unhex(meta);
  if (b.length !== p.discoveryBytes && b.length !== p.metaBytes)
    reject("truncated_key");
  const base = b.slice(0, p.discoveryBytes);
  const codec = profile === REFERENCE_PROFILE ? suite : undefined;
  let decoded;
  try {
    decoded = decodeMetaAddress(base, codec);
  } catch {
    reject("invalid_ek");
  }
  const bootstrap = b.length === p.metaBytes;
  const verifier = bootstrap
    ? bytesToHex(b.slice(p.discoveryBytes, p.discoveryBytes + 20))
    : null;
  const claimKey = bootstrap
    ? bytesToHex(b.slice(p.discoveryBytes + 20, -1))
    : null;
  const mode = bootstrap ? b.at(-1) : null;
  if (profile === GHOST_PROFILE && bootstrap) {
    if (![1, 2].includes(mode)) reject("bad_mode");
    if (!same(verifier, LEAN) || /^0x0+$/.test(claimKey))
      reject("unsupported_account");
  }
  return { p, base, decoded, bootstrap, verifier, claimKey, mode };
}

// Published test mnemonics only. The active wallet never calls this derivation.
export async function deriveReference(input) {
  if (
    input.schemeId !== 3 ||
    !Number.isSafeInteger(input.index) ||
    input.index < 0 ||
    input.index >= 2 ** 31
  )
    reject("wrong_scheme");
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(input.mnemonic.normalize("NFKD")),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const seed = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-512",
        salt: enc.encode("mnemonic" + input.passphrase.normalize("NFKD")),
        iterations: 2048,
      },
      material,
      512,
    ),
  );
  const master = hmac(sha512, enc.encode("Ethereum PQ seed"), seed);
  const node = (path) => {
    let k = master.slice(0, 32),
      c = master.slice(32);
    for (const index of path) {
      const data = new Uint8Array(37);
      data.set(k, 1);
      new DataView(data.buffer).setUint32(33, index + 2 ** 31, false);
      const next = hmac(sha512, c, data);
      k = next.slice(0, 32);
      c = next.slice(32);
    }
    return k;
  };
  const component = (key, alg, length) => {
    const tag = enc.encode(alg),
      info = new Uint8Array(tag.length + 2);
    info.set(tag);
    new DataView(info.buffer).setUint16(tag.length, length, false);
    return expand(sha256, key, info, length);
  };
  const scalar = (key) =>
    toHex(
      (BigInt(bytesToHex(component(key, "secp256k1", 48))) %
        (secp256k1.Point.Fn.ORDER - 1n)) +
        1n,
      { size: 32 },
    );
  const spendNode = node([5564, 3, 0, input.index]),
    viewNode = node([5564, 3, 1, input.index]);
  const spending = unhex(scalar(spendNode)),
    viewing = unhex(scalar(viewNode));
  const kemSeed = component(viewNode, "ML-KEM-1024", 64),
    kem = ML_KEM_1024.keygen(kemSeed);
  return {
    seed,
    master: master.slice(0, 32),
    spendNode,
    viewNode,
    spending,
    viewing,
    kemSeed,
    ...kem,
    spendingPublicKey: secp256k1.getPublicKey(spending, true),
    viewingPublicKey: secp256k1.getPublicKey(viewing, true),
  };
}
function referenceOutput(parsed, secret) {
  const ecAddress = deriveStealthAddress(
    parsed.decoded.spendingPublicKey,
    secret,
  );
  if (!ecAddress) reject("offset_out_of_range");
  if (!parsed.bootstrap) return { address: ecAddress, ecAddress };
  if (![1, 2].includes(parsed.mode)) reject("bad_mode");
  const keyId = keccak256(concatHex([parsed.verifier, parsed.claimKey]));
  const salt = keccak256(
    concatHex([toHex("PQSAB/salt/v1"), bytesToHex(secret)]),
  );
  const initCode = concatHex([
    parsed.p.initCodePrefix,
    keyId,
    toHex(parsed.mode, { size: 1 }),
    parsed.mode === 2 ? ecAddress : "0x" + "00".repeat(20),
  ]);
  const initCodeHash = keccak256(initCode);
  return {
    ecAddress,
    keyId,
    salt,
    initCodeHash,
    address: getCreate2Address({
      from: parsed.p.factory,
      salt,
      bytecodeHash: initCodeHash,
    }),
  };
}
export function scanReference(keys, ann) {
  const parsed = parseInteropMeta({ ...ann, profile: REFERENCE_PROFILE });
  const ct = unhex(ann.ct);
  if (ct.length !== parsed.p.ciphertextBytes) reject("bad_ciphertext_length");
  if (
    !same(
      bytesToHex(parsed.decoded.spendingPublicKey),
      bytesToHex(keys.spendingPublicKey),
    ) ||
    !same(
      bytesToHex(parsed.decoded.viewingPublicKey),
      bytesToHex(keys.viewingPublicKey),
    ) ||
    !same(bytesToHex(parsed.decoded.encapsulationKey), bytesToHex(keys.ek))
  )
    reject("meta_identity_mismatch");
  const epk = unhex(ann.epk);
  const ssEc = secp256k1.getSharedSecret(keys.viewing, epk, true).slice(1);
  const ssPq = ML_KEM_1024.decapsulate(ct, keys.dk);
  const secret = hybridCombine(
    {
      ssEc,
      ssPq,
      epk,
      ct,
      viewingPublicKey: keys.viewingPublicKey,
      encapsulationKey: keys.ek,
    },
    suite,
  );
  try {
    const output = referenceOutput(parsed, secret);
    if (viewTag(secret) !== ann.view_tag) reject("view_tag_mismatch");
    if (!same(output.address, ann.stealth_address)) reject("address_mismatch");
    return { ...output, secret: bytesToHex(secret) };
  } finally {
    secret.fill(0);
    ssEc.fill(0);
    ssPq.fill(0);
  }
}

export async function checkDerivationCase(c) {
  const input = c.kind === "positive" ? c.input : c.base_input;
  const keys = await deriveReference(input);
  try {
    if (c.kind === "negative") {
      try {
        scanReference(keys, c.announcement);
      } catch (e) {
        if (e instanceof InteropError)
          return { ok: e.code === c.expect_error, code: e.code };
        throw e;
      }
      return { ok: false, code: "accepted_negative" };
    }
    const plain = bytesToHex(
      cat(keys.spendingPublicKey, keys.viewingPublicKey, keys.ek),
    );
    const b = input.bootstrap;
    const meta = b
      ? concatHex([plain, b.verifier, b.claim_key, toHex(b.mode, { size: 1 })])
      : plain;
    const parsed = parseInteropMeta({
      profile: REFERENCE_PROFILE,
      schemeId: input.schemeId,
      suite: "ML-KEM-1024",
      meta,
    });
    const epk = secp256k1.getPublicKey(unhex(input.eph_sk), true);
    const ssEc = secp256k1
      .getSharedSecret(unhex(input.eph_sk), keys.viewingPublicKey, true)
      .slice(1);
    const { ct, ss: ssPq } = ML_KEM_1024.encapsulate(
      keys.ek,
      unhex(input.kem_msg),
    );
    const secret = hybridCombine(
      {
        ssEc,
        ssPq,
        epk,
        ct,
        viewingPublicKey: keys.viewingPublicKey,
        encapsulationKey: keys.ek,
      },
      suite,
    );
    try {
      const output = referenceOutput(parsed, secret);
      const fields = {
        bip39_seed: bytesToHex(keys.seed),
        master_key: bytesToHex(keys.master),
        spend_node_key: bytesToHex(keys.spendNode),
        view_node_key: bytesToHex(keys.viewNode),
        spending_pk: bytesToHex(keys.spendingPublicKey),
        viewing_pk_ec: bytesToHex(keys.viewingPublicKey),
        kem_seed_d_z: bytesToHex(keys.kemSeed),
        ek_keccak256: keccak256(keys.ek),
        meta_8441_keccak256: keccak256(plain),
        epk: bytesToHex(epk),
        ct_keccak256: keccak256(ct),
        ss_ec: bytesToHex(ssEc),
        ss_pq: bytesToHex(ssPq),
        ss: bytesToHex(secret),
        view_tag: toHex(viewTag(secret), { size: 1 }),
        ec_addr: output.ecAddress,
      };
      // The public key is independently checked against the fixture as well.
      const offset = BigInt(
        bytesToHex(sha256(cat(enc.encode("pq-stealth/offset/v1"), secret))),
      );
      fields.stealth_pk = bytesToHex(
        secp256k1.Point.fromBytes(keys.spendingPublicKey)
          .add(secp256k1.Point.BASE.multiply(offset))
          .toBytes(true),
      );
      if (b)
        Object.assign(fields, {
          meta_bootstrap_keccak256: keccak256(meta),
          key_id: output.keyId,
          salt: output.salt,
          initcode_keccak256: output.initCodeHash,
          account: output.address,
        });
      const mismatches = Object.entries(c.expected)
        .filter(([k, v]) => !Object.hasOwn(fields, k) || !same(fields[k], v))
        .map(([k]) => k);
      const scan = scanReference(keys, {
        schemeId: 3,
        suite: "ML-KEM-1024",
        meta,
        epk: bytesToHex(epk),
        ct: bytesToHex(ct),
        view_tag: viewTag(secret),
        stealth_address: output.address,
      });
      return {
        ok: !mismatches.length && scan.secret === bytesToHex(secret),
        code: mismatches.length ? "field_mismatch" : "ok",
        mismatches,
      };
    } finally {
      secret.fill(0);
      ssEc.fill(0);
      ssPq.fill(0);
    }
  } finally {
    for (const v of Object.values(keys)) if (v instanceof Uint8Array) v.fill(0);
  }
}

export async function runtimeHashes(runtime) {
  const b = unhex(runtime);
  return {
    bytes: b.length,
    keccak256: keccak256(b),
    sha256: bytesToHex(
      new Uint8Array(await crypto.subtle.digest("SHA-256", b)),
    ),
  };
}
export const canonical = (x) =>
  Array.isArray(x)
    ? "[" + x.map(canonical).join(",") + "]"
    : x && typeof x === "object"
      ? "{" +
        Object.keys(x)
          .sort()
          .map((k) => JSON.stringify(k) + ":" + canonical(x[k]))
          .join(",") +
        "}"
      : JSON.stringify(x);
export async function receiptId(receipt) {
  const { id, ...body } = receipt;
  return bytesToHex(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        enc.encode("pq-bootstrap-receipt/v1\n" + canonical(body)),
      ),
    ),
  );
}
export async function verifyInteropReceipt(record, expect, runtime) {
  const p = requireEvidenceContext(record);
  requireEvidenceContext(expect);
  if (
    record.profile !== expect.profile ||
    record.network !== expect.network ||
    record.provenance !== expect.provenance
  )
    throw Error(
      "Cannot compare evidence from different profiles or provenance",
    );
  const r = record.receipt,
    pin = expect.receipt;
  const no = (code, frame) => ({
    ok: false,
    code,
    ...(frame === undefined ? {} : { frame }),
  });
  const addr = (a) => typeof a === "string" && /^0x[0-9a-f]{40}$/.test(a);
  const dec = (v) => typeof v === "string" && /^(0|[1-9][0-9]*)$/.test(v);
  if (
    !r ||
    r.version !== 1 ||
    !Number.isInteger(r.chain_id) ||
    !/^0x[0-9a-f]{64}$/.test(r.id) ||
    !addr(r.sender) ||
    !Number.isInteger(r.nonce) ||
    !Array.isArray(r.frames) ||
    !r.frames.length ||
    !r.frames.every(
      (f) =>
        f &&
        Number.isInteger(f.index) &&
        [0, 1].includes(f.status) &&
        Number.isInteger(f.gas_used),
    ) ||
    !r.account_code ||
    !Number.isInteger(r.account_code.runtime_size) ||
    !/^0x[0-9a-f]{64}$/.test(r.account_code.runtime_sha256) ||
    !r.transfer ||
    !addr(r.transfer.to) ||
    ![
      r.transfer.amount,
      r.transfer.recipient_balance_before,
      r.transfer.recipient_balance_after,
    ].every(dec)
  )
    return no("bad_receipt_shape");
  if (r.chain_id !== p.chainId || r.chain_id !== pin.chain_id)
    return no("wrong_chain");
  if ((await receiptId(r)) !== r.id) return no("receipt_id_mismatch");
  if ((pin.seen ?? []).includes(r.id)) return no("replayed_receipt");
  if (r.sender !== pin.account) return no("wrong_account");
  const failed = r.frames.find((f) => f.status !== 1);
  if (failed) return no("frame_failed", failed.index);
  const hashes = await runtimeHashes(runtime);
  if (
    r.account_code.runtime_size !== pin.runtime_size ||
    hashes.bytes !== p.runtimeBytes ||
    hashes.bytes !== pin.runtime_size
  )
    return no("runtime_size_mismatch");
  if (
    r.account_code.runtime_sha256 !== pin.runtime_sha256 ||
    hashes.sha256 !== pin.runtime_sha256 ||
    (pin.runtime_keccak256 !== undefined &&
      hashes.keccak256 !== pin.runtime_keccak256)
  )
    return no("runtime_hash_mismatch");
  if (r.transfer.to !== pin.recipient) return no("wrong_recipient");
  if (r.transfer.amount !== pin.amount) return no("wrong_amount");
  const delta =
    BigInt(r.transfer.recipient_balance_after) -
    BigInt(r.transfer.recipient_balance_before);
  if (delta === 0n) return no("transfer_not_executed");
  if (delta !== BigInt(pin.amount)) return no("balance_delta_mismatch");
  return {
    ok: true,
    code: "ok",
    profile: p.id,
    network: record.network,
    provenance: record.provenance,
    runtime: hashes,
  };
}

export async function normalizeGhostEvidence(
  evidence,
  receipt,
  runtime,
  transaction,
) {
  if (
    evidence.profile !== GHOST_PROFILE ||
    evidence.network !== "hegota-devnet-0" ||
    evidence.provenance !== "measured"
  )
    throw Error("Measured GHOST evidence needs explicit provenance");
  const context = {
    profile: evidence.profile,
    network: evidence.network,
    provenance: evidence.provenance,
    chainId: evidence.chainId,
  };
  requireEvidenceContext(context);
  const hashes = await runtimeHashes(runtime);
  if (
    hashes.bytes !== 317 ||
    hashes.keccak256 !== evidence.account.runtimeCodeHash ||
    evidence.account.runtimeBytes !== 317
  )
    throw Error("GHOST runtime does not match the measured evidence");
  if (
    !same(receipt.transactionHash, evidence.spend.hash) ||
    !same(receipt.blockHash, evidence.spend.blockHash) ||
    Number(BigInt(receipt.blockNumber)) !== evidence.spend.blockNumber ||
    !same(receipt.from, evidence.sender) ||
    receipt.status !== "0x1" ||
    receipt.frameReceipts.length !== evidence.spend.frames.length ||
    !transaction ||
    !same(transaction.hash, receipt.transactionHash) ||
    !same(transaction.blockHash, receipt.blockHash) ||
    !/^0x[0-9a-f]+$/i.test(transaction.nonce)
  )
    throw Error("Measured receipt identity differs");
  if (
    !hasNativeTransfer(receipt, {
      hash: evidence.spend.hash,
      sender: evidence.sender,
      destination: evidence.destination,
      amount: BigInt(evidence.spend.amountWei),
      frameCount: evidence.spend.frames.length,
    })
  )
    throw Error("Measured receipt has no matching native transfer evidence");
  const normalized = {
    version: 1,
    chain_id: evidence.chainId,
    sender: evidence.sender.toLowerCase(),
    nonce: Number(BigInt(transaction.nonce)),
    transaction_hash: receipt.transactionHash,
    block_hash: receipt.blockHash,
    block_number: evidence.spend.blockNumber,
    frames: receipt.frameReceipts.map((f, index) => ({
      index,
      status: Number(BigInt(f.status)),
      gas_used: Number(BigInt(f.gasUsed)),
    })),
    account_code: { runtime_size: hashes.bytes, runtime_sha256: hashes.sha256 },
    transfer: {
      to: evidence.destination.toLowerCase(),
      amount: evidence.spend.amountWei,
      recipient_balance_before: evidence.balances.destinationBeforeWei,
      recipient_balance_after: evidence.balances.destinationAfterWei,
    },
  };
  normalized.id = await receiptId(normalized);
  return { ...context, receipt: normalized };
}

export function adaptReferenceFrames(tx) {
  if (!Array.isArray(tx.frames) || !tx.frames.length || tx.frames.length > 64)
    throw Object.assign(new InteropError("bad_frame_count"), { frame: -1 });
  const no = (code, frame) => {
    throw Object.assign(new InteropError(code), { frame });
  };
  const frames = tx.frames.map((f, i) => {
    if (f.target === undefined || f.target === null || f.target === "0x")
      no("empty_target", i);
    if (!/^0x[0-9a-f]{40}$/i.test(f.target)) no("bad_target_length", i);
    if (/^0x0{40}$/i.test(f.target)) no("zero_target", i);
    if (f.mode !== 2 && BigInt(f.value ?? 0) !== 0n)
      no("value_in_non_sender_frame", i);
    const data =
      typeof f.data === "object" && f.data !== null
        ? toHex(new Uint8Array(f.data.len).fill(parseInt(f.data.fill, 16)))
        : (f.data ?? "0x");
    const bytes = unhex(data);
    if (f.mode === 3) {
      if (i && tx.frames[i - 1].mode !== 3) no("proof_not_leading", i);
      if (
        f.flags !== 0 ||
        f.limits.state !== 0 ||
        bytes.length < 64 ||
        bytes.slice(0, 32).every((b) => b === 0)
      )
        no("bad_proof_frame", i);
    }
    if (f.flags & 2 && f.mode !== 3 && !same(f.target, tx.sender))
      no("approve_execution_target_not_sender", i);
    return {
      mode: f.mode,
      flags: f.flags,
      target: f.target.toLowerCase(),
      gasLimit: f.limits.execution,
      stateGasLimit: f.limits.state,
      value: BigInt(f.value ?? 0),
      data,
    };
  });
  return {
    chainId: tx.chain_id,
    sender: tx.sender,
    nonce: BigInt(tx.nonce),
    maxFee: 1n,
    maxPriorityFeePerGas: 0n,
    frames,
  };
}
export function checkFrameCase(c) {
  let tx;
  try {
    tx = adaptReferenceFrames(c.tx);
  } catch (e) {
    return {
      ok:
        c.kind === "negative" &&
        e.code === c.expected.code &&
        e.frame === c.expected.frame,
      code: e.code,
      frame: e.frame,
    };
  }
  if (c.kind === "negative") return { ok: false, code: "accepted_negative" };
  const models = (intrinsic) => {
    let dataCost = 0,
      valueCost = 0,
      contentBytes = 0,
      execution = 0,
      state = 0;
    const encoded = fields(tx)[4];
    for (let i = 0; i < tx.frames.length; i++) {
      const f = tx.frames[i],
        data = unhex(f.data);
      let tokens = 0;
      for (let k = 0; k < data.length; k++)
        tokens += f.mode === 3 && k >= 64 ? 4 : data[k] === 0 ? 1 : 4;
      dataCost += 4 * tokens;
      if (f.value > 0n && !same(f.target, tx.sender)) valueCost += 6000;
      contentBytes += (toRlp(encoded[i]).length - 2) / 2;
      execution += f.gasLimit;
      state += f.stateGasLimit;
    }
    const frameIntrinsic =
      intrinsic + tx.frames.length * 475 + dataCost + valueCost;
    const floor = intrinsic + contentBytes * 64;
    return {
      frame_tx_intrinsic_gas: frameIntrinsic,
      calldata_floor_gas: floor,
      standard_gas_limit: frameIntrinsic + execution + state,
      max_gas: Math.max(frameIntrinsic + execution + state, floor + state),
      content_bytes: contentBytes,
    };
  };
  const current = models(9000),
    old = models(12000);
  const ok =
    JSON.stringify(tx.frames.map((f) => f.target)) ===
      JSON.stringify(c.expected.resolved_targets) &&
    Object.entries(current).every(
      ([k, v]) => c.expected.gas_modelled_9000[k] === v,
    ) &&
    ["frame_tx_intrinsic_gas", "calldata_floor_gas"].every(
      (k) => c.expected.gas_modelled_12000[k] === old[k],
    );
  return {
    ok,
    code: ok ? "ok" : "frame_model_mismatch",
    provenance: "synthetic",
  };
}
