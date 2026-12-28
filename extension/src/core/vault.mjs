import { bytesToHex, hexToBytes } from "viem";
async function key(password, salt, usages) {
  if (
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 256
  )
    throw Error("Use a backup passphrase of 12–256 characters.");
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 260000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}
export async function seal(payload, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12)),
    k = await key(password, salt, ["encrypt"]);
  const text = new TextEncoder().encode(JSON.stringify(payload));
  try {
    return {
      schema: "ghost/encrypted-research-backup/v1",
      kdf: "PBKDF2-SHA256",
      iterations: 260000,
      cipher: "AES-256-GCM",
      salt: bytesToHex(salt),
      iv: bytesToHex(iv),
      ciphertext: bytesToHex(
        new Uint8Array(
          await crypto.subtle.encrypt(
            {
              name: "AES-GCM",
              iv,
              additionalData: new TextEncoder().encode(
                "GHOST/research-backup/v1",
              ),
            },
            k,
            text,
          ),
        ),
      ),
    };
  } finally {
    text.fill(0);
  }
}
export async function unseal(envelope, password) {
  if (
    envelope?.schema !== "ghost/encrypted-research-backup/v1" ||
    envelope.iterations !== 260000 ||
    envelope.kdf !== "PBKDF2-SHA256" ||
    envelope.cipher !== "AES-256-GCM" ||
    !/^0x[0-9a-f]{32}$/i.test(envelope.salt) ||
    !/^0x[0-9a-f]{24}$/i.test(envelope.iv) ||
    !/^0x[0-9a-f]{32,1200000}$/i.test(envelope.ciphertext) ||
    envelope.ciphertext.length % 2
  )
    throw Error("Invalid GHOST encrypted backup.");
  let plain;
  try {
    const k = await key(password, hexToBytes(envelope.salt), ["decrypt"]);
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: hexToBytes(envelope.iv),
          additionalData: new TextEncoder().encode("GHOST/research-backup/v1"),
        },
        k,
        hexToBytes(envelope.ciphertext),
      ),
    );
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw Error("Backup could not be unlocked. Check the passphrase and file.");
  } finally {
    plain?.fill(0);
  }
}
