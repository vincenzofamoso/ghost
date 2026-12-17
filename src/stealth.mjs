import {
  deriveKeys,
  decodeMetaAddress,
  generateStealthAddress,
  hybridCombine,
  ML_KEM_768,
  viewTag,
  deriveStealthAddress,
  deriveStealthKey,
  bindScanner,
} from "erc8441-ts";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { generateKey, verify } from "@hypertree/core";
import {
  bytesToHex,
  hexToBytes,
  concatHex,
  keccak256,
  getAddress,
  toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { counterfactual, LEAN, ACCOUNT_VERSION } from "./account.mjs";
import {
  signatureHash,
  encodeFrameTransaction,
  transactionHash,
  DEVNET_ID,
} from "./frames.mjs";
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
export const EXPERIMENTAL_SCHEME = BigInt(
  keccak256(toHex("GHOST/PQSAB/research/v1")),
);
export async function identity(seed = random(32), mode = 1) {
  if (seed.length !== 32 || ![1, 2].includes(mode))
    throw Error("Invalid research identity");
  const keys = deriveKeys(seed);
  const pqSeed = hexToBytes(
    keccak256(
      concatHex([toHex("GHOST/research/lean-key/v1"), bytesToHex(seed)]),
    ),
  );
  let pq;
  try {
    pq = await generateKey(pqSeed);
  } finally {
    pqSeed.fill(0);
  }
  const claimKey = keccak256(pq.publicKey),
    keyId = keccak256(concatHex([LEAN, claimKey]));
  const meta = concatHex([
    bytesToHex(keys.metaAddress),
    LEAN,
    claimKey,
    toHex(mode, { size: 1 }),
  ]);
  return { seed: seed.slice(), keys, pq, mode, claimKey, keyId, meta };
}
export function publicIdentity(owner) {
  return {
    meta: owner.meta,
    fingerprint: keccak256(owner.meta),
    mode: owner.mode,
    claimKey: owner.claimKey,
    metaBytes: 1303,
    discoveryBytes: 1250,
    publicKeyBytes: owner.pq.publicKey.length,
    accountVersion: ACCOUNT_VERSION,
  };
}
export function parseMeta(meta) {
  if (
    typeof meta !== "string" ||
    !/^0x[0-9a-f]+$/i.test(meta) ||
    meta.length !== 2608
  )
    throw Error("Expected a 1,303-byte GHOST draft meta-address.");
  const bytes = hexToBytes(meta),
    base = bytes.slice(0, 1250),
    verifier = bytesToHex(bytes.slice(1250, 1270)),
    claimKey = bytesToHex(bytes.slice(1270, 1302)),
    mode = bytes[1302];
  if (
    verifier.toLowerCase() !== LEAN.toLowerCase() ||
    ![1, 2].includes(mode) ||
    /^0x0+$/.test(claimKey)
  )
    throw Error("Unsupported verifier, claim key or account mode.");
  return {
    base,
    decoded: decodeMetaAddress(base),
    verifier,
    claimKey,
    keyId: keccak256(concatHex([verifier, claimKey])),
    mode,
  };
}
function combine(meta, esk, randomness) {
  const p = meta.decoded,
    ec = secp256k1.getSharedSecret(esk, p.viewingPublicKey, true).slice(1),
    { ct, ss } = ML_KEM_768.encapsulate(p.encapsulationKey, randomness);
  return hybridCombine({
    ssEc: ec,
    ssPq: ss,
    epk: secp256k1.getPublicKey(esk, true),
    ct,
    viewingPublicKey: p.viewingPublicKey,
    encapsulationKey: p.encapsulationKey,
  });
}
function fromSecret(meta, ss) {
  const ecAddress = deriveStealthAddress(meta.decoded.spendingPublicKey, ss);
  if (!ecAddress) throw Error("Invalid payment offset");
  return {
    ...counterfactual(bytesToHex(ss), meta.keyId, meta.mode, ecAddress),
    mode: meta.mode,
    claimKey: meta.claimKey,
    ecAddress,
  };
}
export function generateOutput(metaHex) {
  const meta = parseMeta(metaHex),
    esk = secp256k1.utils.randomSecretKey(),
    r = random(32);
  try {
    const generated = generateStealthAddress(meta.base, {
      ephemeralSecretKey: esk,
      encapsulationRandomness: r,
    });
    const ss = combine(meta, esk, r);
    try {
      return {
        ...fromSecret(meta, ss),
        envelope: {
          schema: "ghost/announcement/v1",
          accountVersion: ACCOUNT_VERSION,
          chainId: DEVNET_ID,
          schemeId: String(EXPERIMENTAL_SCHEME),
          stealthAddress: fromSecret(meta, ss).address,
          ephemeralPubKey: bytesToHex(generated.ephemeralPubKey),
          metadata: toHex(generated.viewTag, { size: 1 }),
        },
      };
    } finally {
      ss.fill(0);
    }
  } finally {
    esk.fill(0);
    r.fill(0);
  }
}
export function scanOutput(owner, envelope) {
  try {
    if (
      envelope.schema !== "ghost/announcement/v1" ||
      envelope.accountVersion !== ACCOUNT_VERSION ||
      envelope.chainId !== DEVNET_ID ||
      BigInt(envelope.schemeId) !== EXPERIMENTAL_SCHEME ||
      !/^0x[0-9a-f]{2242}$/i.test(envelope.ephemeralPubKey) ||
      !/^0x[0-9a-f]{2,}$/i.test(envelope.metadata) ||
      envelope.metadata.length % 2 !== 0
    )
      return null;
    const meta = parseMeta(owner.meta),
      scanner = bindScanner(owner.keys.trackingKey, meta.decoded),
      epk = hexToBytes(envelope.ephemeralPubKey),
      ephemeral = epk.slice(0, 33),
      ct = epk.slice(33);
    let ss;
    try {
      ss = hybridCombine({
        ssEc: secp256k1
          .getSharedSecret(scanner.viewingKey, ephemeral, true)
          .slice(1),
        ssPq: ML_KEM_768.decapsulate(ct, scanner.decapsulationKey),
        epk: ephemeral,
        ct,
        viewingPublicKey: scanner.viewingPublicKey,
        encapsulationKey: scanner.encapsulationKey,
      });
      if (viewTag(ss) !== hexToBytes(envelope.metadata)[0]) return null;
      const output = fromSecret(meta, ss);
      if (
        output.address.toLowerCase() !==
        getAddress(envelope.stealthAddress).toLowerCase()
      )
        return null;
      return { ...output, envelope };
    } finally {
      ss?.fill(0);
      scanner.viewingKey.fill(0);
      scanner.decapsulationKey.fill(0);
    }
  } catch {
    return null;
  }
}
export function claimSecret(owner, output) {
  const meta = parseMeta(owner.meta),
    scanner = bindScanner(owner.keys.trackingKey, meta.decoded),
    epk = hexToBytes(output.envelope.ephemeralPubKey);
  try {
    return hybridCombine({
      ssEc: secp256k1
        .getSharedSecret(scanner.viewingKey, epk.slice(0, 33), true)
        .slice(1),
      ssPq: ML_KEM_768.decapsulate(epk.slice(33), scanner.decapsulationKey),
      epk: epk.slice(0, 33),
      ct: epk.slice(33),
      viewingPublicKey: scanner.viewingPublicKey,
      encapsulationKey: scanner.encapsulationKey,
    });
  } finally {
    scanner.viewingKey.fill(0);
    scanner.decapsulationKey.fill(0);
  }
}
export async function signPlan(owner, output, tx) {
  if (
    !scanOutput(owner, output.envelope) ||
    tx.sender.toLowerCase() !== output.address.toLowerCase()
  )
    throw Error("This identity does not own the output.");
  const hash = signatureHash(tx),
    message = new Uint8Array(36);
  message.set(hexToBytes(hash));
  const signature = owner.pq.sign(message);
  if (!(await verify(owner.pq.publicKey, message, signature)))
    throw Error("Local PQ verification failed.");
  tx.frames[0].data = concatHex([
    owner.claimKey,
    "0x" + "00".repeat(32),
    bytesToHex(owner.pq.publicKey),
    bytesToHex(signature),
  ]);
  if (owner.mode === 2) {
    const ss = claimSecret(owner, output);
    let sk;
    try {
      sk = deriveStealthKey(owner.keys.masterKey, ss);
      const sig = await privateKeyToAccount(bytesToHex(sk)).sign({ hash });
      const v = parseInt(sig.slice(-2), 16) - 27;
      tx.frames[1].data = concatHex([
        tx.frames[1].data.slice(0, 130),
        toHex(v, { size: 1 }),
        "0x" + sig.slice(2, -2),
      ]);
    } finally {
      ss.fill(0);
      sk?.fill(0);
    }
  }
  if (signatureHash(tx) !== hash) throw Error("Plan changed during signing");
  return {
    tx,
    raw: encodeFrameTransaction(tx),
    hash: transactionHash(tx),
    localVerified: true,
    signatureBytes: signature.length,
    publicKeyBytes: owner.pq.publicKey.length,
  };
}
export function destroy(owner) {
  if (!owner) return;
  owner.pq.free();
  owner.seed.fill(0);
  owner.keys.masterKey.fill(0);
  owner.keys.trackingKey.fill(0);
}
