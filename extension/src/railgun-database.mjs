import { AbstractLevelDOWN, AbstractIterator } from "abstract-leveldown";
import { Buffer } from "buffer";

// RAILGUN encrypts wallet keys itself. Encrypt database values too, including
// locally indexed notes and balances. Range-scan keys remain local index keys.
export class EncryptedRailgunDB extends AbstractLevelDOWN {
  constructor(backend, encryptionKey) {
    super({
      bufferKeys: true,
      snapshots: true,
      permanence: true,
      clear: false,
    });
    this.backend = backend;
    this.ready = crypto.subtle
      .importKey("raw", Buffer.from(encryptionKey, "hex"), "HKDF", false, [
        "deriveKey",
      ])
      .then((key) =>
        crypto.subtle.deriveKey(
          {
            name: "HKDF",
            hash: "SHA-256",
            salt: new Uint8Array(32),
            info: new TextEncoder().encode("ghost/railgun/database/v1"),
          },
          key,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        ),
      );
  }
  _open(options, cb) {
    this.backend.open(options, cb);
  }
  _close(cb) {
    this.backend.close(cb);
  }
  async encode(key, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: Buffer.from(key) },
      await this.ready,
      Buffer.from(value),
    );
    return Buffer.concat([
      Buffer.from([1]),
      Buffer.from(iv),
      Buffer.from(bytes),
    ]);
  }
  async decode(key, value) {
    const bytes = Buffer.from(value);
    if (bytes[0] !== 1 || bytes.length < 30)
      throw Error("Invalid encrypted RAILGUN database record");
    try {
      return Buffer.from(
        await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: bytes.subarray(1, 13),
            additionalData: Buffer.from(key),
          },
          await this.ready,
          bytes.subarray(13),
        ),
      );
    } catch {
      throw Error("RAILGUN database authentication failed");
    }
  }
  _get(key, options, cb) {
    this.backend.get(key, { ...options, asBuffer: true }, (err, value) => {
      if (err) return cb(err);
      this.decode(key, value).then(
        (v) => cb(null, options.asBuffer === false ? v.toString() : v),
        cb,
      );
    });
  }
  _put(key, value, options, cb) {
    this.encode(key, value).then(
      (v) => this.backend.put(key, v, options, cb),
      cb,
    );
  }
  _del(key, options, cb) {
    this.backend.del(key, options, cb);
  }
  _batch(ops, options, cb) {
    Promise.all(
      ops.map(async (o) =>
        o.type === "put"
          ? { ...o, value: await this.encode(o.key, o.value) }
          : o,
      ),
    ).then((batch) => this.backend.batch(batch, options, cb), cb);
  }
  _iterator(options) {
    const db = this;
    const source = this.backend.iterator({
      ...options,
      keyAsBuffer: true,
      valueAsBuffer: true,
      keys: true,
      values: true,
    });
    return new (class extends AbstractIterator {
      constructor() {
        super(db);
      }
      _next(cb) {
        source.next((err, key, value) => {
          if (err || key === undefined) return cb(err, key, value);
          db.decode(key, value).then(
            (v) =>
              cb(
                null,
                options.keyAsBuffer === false ? key.toString() : key,
                options.values === false
                  ? undefined
                  : options.valueAsBuffer === false
                    ? v.toString()
                    : v,
              ),
            cb,
          );
        });
      }
      _end(cb) {
        source.end(cb);
      }
      _seek(target) {
        source.seek(target);
      }
    })();
  }
}
