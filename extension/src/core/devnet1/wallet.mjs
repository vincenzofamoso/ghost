import {
  deriveKeys,
  defineSuite,
  ML_KEM_1024,
  decodeMetaAddress,
  generateStealthAddress,
  hybridCombine,
  bindScanner,
  viewTag,
} from "erc8441-ts";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sphincs160 } from "@hypertree/core";
import { bytesToHex, hexToBytes, concatHex, keccak256, toHex } from "viem";
import {
  PROFILE,
  ACCOUNT_VERSION,
  CHAIN_ID,
  SCHEME_ID,
  META_TAG,
  META_BYTES,
  requireContext,
} from "./profile.mjs";
import { counterfactual, claim } from "./account.mjs";
import {
  signatureHash,
  transactionHash,
  encodeFrameTransaction,
  makePlan,
} from "./frames.mjs";
import { seal, unseal } from "../vault.mjs";
export const SUITE = defineSuite({
  schemeId: SCHEME_ID,
  name: "GHOST/devnet-1/discovery/v1",
  kem: ML_KEM_1024,
  combinerDomain: "GHOST/devnet-1/hybrid/v1",
});
// No global registerSuite call. Historical scheme 3 and legacy wallets are untouched.
const context = {
  profile: PROFILE,
  accountVersion: ACCOUNT_VERSION,
  chainId: CHAIN_ID,
};
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
export async function identity(seed = random(32)) {
  if (!(seed instanceof Uint8Array) || seed.length !== 32)
    throw Error("Expected a 32-byte seed");
  const keys = deriveKeys(seed, 0, SUITE);
  const pqSeed = hexToBytes(
    keccak256(
      concatHex([toHex("GHOST/devnet-1/lean-key/v1"), bytesToHex(seed)]),
    ),
  );
  let pq;
  try {
    pq = await sphincs160.generateKey(pqSeed);
  } catch (e) {
    keys.masterKey.fill(0);
    keys.trackingKey.fill(0);
    throw e;
  } finally {
    pqSeed.fill(0);
  }
  const publicKey = bytesToHex(pq.publicKey);
  const meta = concatHex([META_TAG, bytesToHex(keys.metaAddress), publicKey]);
  return { ...context, seed: seed.slice(), keys, pq, publicKey, meta };
}
export function publicIdentity(owner) {
  return {
    ...context,
    meta: owner.meta,
    fingerprint: keccak256(owner.meta),
    publicKey: owner.publicKey,
    metaBytes: META_BYTES,
    discoveryBytes: 1634,
    publicKeyBytes: 40,
  };
}
export function parseMeta(meta) {
  if (
    typeof meta !== "string" ||
    !/^0x[0-9a-f]+$/i.test(meta) ||
    meta.length !== 2 + META_BYTES * 2 ||
    meta.slice(0, 10).toLowerCase() !== META_TAG
  )
    throw Error("Expected a tagged GHOST devnet-1 meta-address (1,678 bytes)");
  const b = hexToBytes(meta),
    base = b.slice(4, 1638),
    publicKey = bytesToHex(b.slice(1638));
  claim(publicKey);
  return { base, decoded: decodeMetaAddress(base, SUITE), publicKey };
}
const outputOf = (meta, secret) => ({
  ...context,
  ...counterfactual(bytesToHex(secret), meta.publicKey),
  publicKey: meta.publicKey,
});
export function generateOutput(metaHex) {
  const meta = parseMeta(metaHex),
    esk = secp256k1.utils.randomSecretKey(),
    r = random(32);
  let ss, ec, pq;
  try {
    const generated = generateStealthAddress(
      meta.base,
      { ephemeralSecretKey: esk, encapsulationRandomness: r },
      SUITE,
    );
    ec = secp256k1
      .getSharedSecret(esk, meta.decoded.viewingPublicKey, true)
      .slice(1);
    const { ct, ss: secret } = ML_KEM_1024.encapsulate(
      meta.decoded.encapsulationKey,
      r,
    );
    pq = secret;
    ss = hybridCombine(
      {
        ssEc: ec,
        ssPq: pq,
        epk: secp256k1.getPublicKey(esk, true),
        ct,
        viewingPublicKey: meta.decoded.viewingPublicKey,
        encapsulationKey: meta.decoded.encapsulationKey,
      },
      SUITE,
    );
    const output = outputOf(meta, ss);
    return {
      ...output,
      envelope: {
        schema: "ghost/devnet-1/announcement/v1",
        ...context,
        schemeId: String(SCHEME_ID),
        stealthAddress: output.address,
        ephemeralPubKey: bytesToHex(generated.ephemeralPubKey),
        metadata: toHex(generated.viewTag, { size: 1 }),
      },
    };
  } finally {
    esk.fill(0);
    r.fill(0);
    ss?.fill(0);
    ec?.fill(0);
    pq?.fill(0);
  }
}
export function scanOutput(owner, envelope) {
  let scanner, ss;
  try {
    requireContext(owner);
    requireContext(envelope);
    if (
      envelope.schema !== "ghost/devnet-1/announcement/v1" ||
      envelope.schemeId !== String(SCHEME_ID) ||
      !/^0x[0-9a-f]{3202}$/i.test(envelope.ephemeralPubKey) ||
      !/^0x[0-9a-f]{2}$/i.test(envelope.metadata)
    )
      return null;
    const meta = parseMeta(owner.meta);
    scanner = bindScanner(owner.keys.trackingKey, meta.decoded, SUITE);
    const epk = hexToBytes(envelope.ephemeralPubKey);
    const ec = secp256k1
      .getSharedSecret(scanner.viewingKey, epk.slice(0, 33), true)
      .slice(1);
    const pq = ML_KEM_1024.decapsulate(epk.slice(33), scanner.decapsulationKey);
    try {
      ss = hybridCombine(
        {
          ssEc: ec,
          ssPq: pq,
          epk: epk.slice(0, 33),
          ct: epk.slice(33),
          viewingPublicKey: scanner.viewingPublicKey,
          encapsulationKey: scanner.encapsulationKey,
        },
        SUITE,
      );
    } finally {
      ec.fill(0);
      pq.fill(0);
    }
    if (!ss || viewTag(ss) !== hexToBytes(envelope.metadata)[0]) return null;
    const output = outputOf(meta, ss);
    if (output.address.toLowerCase() !== envelope.stealthAddress.toLowerCase())
      return null;
    return { ...output, envelope };
  } catch {
    return null;
  } finally {
    ss?.fill(0);
    scanner?.viewingKey.fill(0);
    scanner?.decapsulationKey.fill(0);
  }
}
export async function prepare(owner, envelope, options) {
  const output = scanOutput(owner, envelope);
  if (!output)
    throw Error("This output does not belong to the devnet-1 identity");
  const tx = makePlan(output, options),
    message = hexToBytes(signatureHash(tx));
  const signature = owner.pq.sign(message);
  if (
    signature.length !== 6772 ||
    !(await sphincs160.verify(owner.pq.publicKey, message, signature))
  )
    throw Error("Local devnet-1 proof verification failed");
  tx.frames[0].data = concatHex([
    claim(owner.publicKey),
    bytesToHex(signature),
  ]);
  if (bytesToHex(message) !== signatureHash(tx))
    throw Error("Plan changed during signing");
  return {
    tx,
    raw: encodeFrameTransaction(tx),
    hash: transactionHash(tx),
    output,
    signatureBytes: signature.length,
    localVerified: true,
  };
}
export async function backup(owner, outputs, signatures, password) {
  return seal(
    {
      schema: "ghost/devnet-1/identity/v1",
      ...context,
      seed: bytesToHex(owner.seed),
      outputs,
      signatures,
    },
    password,
  );
}
export async function restore(envelope, password) {
  const v = await unseal(envelope, password);
  requireContext(v);
  if (
    v.schema !== "ghost/devnet-1/identity/v1" ||
    !/^0x[0-9a-f]{64}$/i.test(v.seed) ||
    !Array.isArray(v.outputs) ||
    v.outputs.length > 100 ||
    !Number.isSafeInteger(v.signatures) ||
    v.signatures < 0 ||
    v.signatures >= 100
  )
    throw Error("Invalid devnet-1 backup");
  const seed = hexToBytes(v.seed);
  let owner;
  try {
    owner = await identity(seed);
    const outputs = v.outputs.map((e) => scanOutput(owner, e));
    if (outputs.some((o) => !o))
      throw Error("Backup contains an incompatible devnet-1 output");
    return { owner, outputs, signatures: v.signatures };
  } catch (e) {
    destroy(owner);
    throw e;
  } finally {
    seed.fill(0);
    v.seed = "";
  }
}
export function destroy(owner) {
  if (!owner) return;
  owner.pq.free();
  owner.seed.fill(0);
  owner.keys.masterKey.fill(0);
  owner.keys.trackingKey.fill(0);
}
