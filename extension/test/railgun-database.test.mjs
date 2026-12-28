import test from "node:test";
import assert from "node:assert/strict";
import { AbstractLevelDOWN, AbstractIterator } from "abstract-leveldown";
import { EncryptedRailgunDB } from "../src/railgun-database.mjs";
class Memory extends AbstractLevelDOWN {
  constructor() {
    super({ bufferKeys: true });
    this.values = new Map();
  }
  _put(k, v, o, cb) {
    this.values.set(Buffer.from(k).toString(), Buffer.from(v));
    cb();
  }
  _get(k, o, cb) {
    const v = this.values.get(Buffer.from(k).toString());
    if (v === undefined)
      return cb(Object.assign(Error("not found"), { notFound: true }));
    cb(null, v);
  }
  _del(k, o, cb) {
    this.values.delete(Buffer.from(k).toString());
    cb();
  }
  _batch(ops, o, cb) {
    for (const op of ops)
      op.type === "put"
        ? this.values.set(Buffer.from(op.key).toString(), Buffer.from(op.value))
        : this.values.delete(Buffer.from(op.key).toString());
    cb();
  }
  _iterator() {
    const rows = [...this.values.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return new (class extends AbstractIterator {
      constructor(db) {
        super(db);
        this.i = 0;
      }
      _next(cb) {
        const r = rows[this.i++];
        cb(null, r ? Buffer.from(r[0]) : undefined, r?.[1]);
      }
    })(this);
  }
}
const call = (db, name, ...args) =>
  new Promise((resolve, reject) =>
    db[name](...args, (e, v) => (e ? reject(e) : resolve(v))),
  );
test("indexed note values remain encrypted across puts, atomic batches and range scans", async () => {
  const backend = new Memory(),
    db = new EncryptedRailgunDB(backend, "11".repeat(32));
  await call(db, "open", {});
  await call(db, "put", "a", "PRIVATE-NOTE", {});
  await call(
    db,
    "batch",
    [{ type: "put", key: "b", value: "PRIVATE-BALANCE" }],
    {},
  );
  for (const value of backend.values.values()) {
    assert.equal(value[0], 1);
    assert.ok(!value.includes(Buffer.from("PRIVATE")));
  }
  assert.equal(await call(db, "get", "a", { asBuffer: false }), "PRIVATE-NOTE");
  const iterator = db.iterator({ keyAsBuffer: false, valueAsBuffer: false });
  assert.deepEqual(await iterator.next(), ["a", "PRIVATE-NOTE"]);
  assert.deepEqual(await iterator.next(), ["b", "PRIVATE-BALANCE"]);
  await iterator.end();
  const keys = db.iterator({ values: false, keyAsBuffer: false });
  assert.deepEqual(await keys.next(), ["a", undefined]);
  await keys.end();
  await call(db, "del", "a", {});
  await assert.rejects(call(db, "get", "a", {}), /not found/);
});
test("fresh IVs, record-key authentication and wrong encryption keys prevent plaintext substitution", async () => {
  const backend = new Memory(),
    db = new EncryptedRailgunDB(backend, "22".repeat(32));
  await call(db, "open", {});
  await call(db, "put", "a", "secret", {});
  const original = Buffer.from(backend.values.get("a"));
  await call(db, "put", "a", "secret", {});
  assert.notDeepEqual(backend.values.get("a"), original);
  backend.values.set("b", original);
  await assert.rejects(call(db, "get", "b", {}), /authentication failed/);
  const wrong = new EncryptedRailgunDB(backend, "33".repeat(32));
  await call(wrong, "open", {});
  await assert.rejects(call(wrong, "get", "a", {}), /authentication failed/);
  const corrupted = Buffer.from(backend.values.get("a"));
  corrupted[20] ^= 1;
  backend.values.set("a", corrupted);
  await assert.rejects(call(db, "get", "a", {}), /authentication failed/);
});
