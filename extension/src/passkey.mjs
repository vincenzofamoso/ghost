// Passkey unlock: a WebAuthn PRF secret, which never leaves the authenticator
// unless the user verifies, wraps the wallet password on this device only.
// The vault format is unchanged: unlocking still runs the normal
// password path, including attempt backoff.
import { bytesToHex, hexToBytes } from "viem";

export const PASSKEY_SCHEMA = "ghost/passkey-unlock/v1";
const INFO = new TextEncoder().encode("GHOST/passkey-unlock/v1");
const AAD = new TextEncoder().encode("GHOST/passkey-password/v1");

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const fromB64url = (s) =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );

export function validRecord(r) {
  return (
    !!r &&
    r.schema === PASSKEY_SCHEMA &&
    typeof r.credentialId === "string" &&
    /^[A-Za-z0-9_-]{16,1400}$/.test(r.credentialId) &&
    /^0x[0-9a-f]{64}$/i.test(r.prfSalt) &&
    /^0x[0-9a-f]{24}$/i.test(r.iv) &&
    /^0x[0-9a-f]{56,2100}$/i.test(r.ciphertext) &&
    Number.isSafeInteger(r.createdAt) &&
    Object.keys(r).every((k) =>
      [
        "schema",
        "credentialId",
        "prfSalt",
        "iv",
        "ciphertext",
        "createdAt",
      ].includes(k),
    )
  );
}

async function wrappingKey(prf, usage) {
  if (
    !(prf instanceof ArrayBuffer || ArrayBuffer.isView(prf)) ||
    prf.byteLength !== 32
  )
    throw Error("This passkey did not return a PRF secret.");
  const base = await crypto.subtle.importKey("raw", prf, "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: INFO },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

export async function sealPassword(
  prf,
  password,
  credentialId,
  prfSalt,
  now = Date.now(),
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(password);
  try {
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: AAD },
      await wrappingKey(prf, "encrypt"),
      plain,
    );
    return {
      schema: PASSKEY_SCHEMA,
      credentialId,
      prfSalt: bytesToHex(prfSalt),
      iv: bytesToHex(iv),
      ciphertext: bytesToHex(new Uint8Array(ct)),
      createdAt: now,
    };
  } finally {
    plain.fill(0);
  }
}

export async function openPassword(prf, record) {
  if (!validRecord(record)) throw Error("Passkey unlock data is invalid.");
  let plain;
  try {
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: hexToBytes(record.iv), additionalData: AAD },
        await wrappingKey(prf, "decrypt"),
        hexToBytes(record.ciphertext),
      ),
    );
    return new TextDecoder().decode(plain);
  } catch (e) {
    if (/PRF secret/.test(e.message)) throw e;
    throw Error("This passkey cannot unlock GHOST. Use your password.");
  } finally {
    plain?.fill(0);
  }
}

const prfOf = (credential) => credential?.getClientExtensionResults?.().prf;

async function assertPrf(credentialId, prfSalt) {
  const c = await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: "public-key", id: fromB64url(credentialId) }],
      userVerification: "required",
      timeout: 120000,
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  });
  const first = prfOf(c)?.results?.first;
  if (!first)
    throw Error(
      "This passkey does not support PRF, so it cannot unlock GHOST.",
    );
  return new Uint8Array(first);
}

// Creates a passkey and returns the record to store. The password is checked
// by the vault before the record is saved.
export async function enrollPasskey(password) {
  if (!window.PublicKeyCredential || !navigator.credentials?.create)
    throw Error("Passkeys are not available in this browser.");
  const prfSalt = crypto.getRandomValues(new Uint8Array(32));
  const c = await navigator.credentials.create({
    publicKey: {
      rp: { name: "GHOST wallet" },
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: "GHOST wallet on this device",
        displayName: "GHOST wallet",
      },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: {
        userVerification: "required",
        residentKey: "preferred",
      },
      timeout: 120000,
      extensions: { prf: { eval: { first: prfSalt } } },
    },
  });
  const ext = prfOf(c);
  if (ext?.enabled === false || ext === undefined)
    throw Error(
      "This passkey does not support PRF, so it cannot unlock GHOST.",
    );
  const credentialId = b64url(c.rawId);
  // Some authenticators only return the PRF secret on a later assertion.
  const first = ext.results?.first
    ? new Uint8Array(ext.results.first)
    : await assertPrf(credentialId, prfSalt);
  try {
    return await sealPassword(first, password, credentialId, prfSalt);
  } finally {
    first.fill(0);
  }
}

export async function passkeyPassword(record) {
  if (!validRecord(record)) throw Error("Passkey unlock data is invalid.");
  const prf = await assertPrf(record.credentialId, hexToBytes(record.prfSalt));
  try {
    return await openPassword(prf, record);
  } finally {
    prf.fill(0);
  }
}
