import test from "node:test";
import assert from "node:assert/strict";
import { cleanLabel, validLabels, historyCsv } from "../src/labels.mjs";

const A = "0x00000000000000000000000000000000000000aa",
  B = "0x00000000000000000000000000000000000000bb";

test("labels are trimmed, length-limited and free of control characters", () => {
  assert.equal(cleanLabel("  Client   invoice "), "Client invoice");
  assert.equal(cleanLabel(""), "");
  assert.throws(() => cleanLabel("x".repeat(41)), /40 characters/);
  assert.throws(() => cleanLabel("a‮b"), /control/);
  assert.throws(() => cleanLabel(42), /text/);
});

test("backup labels must belong to wallet outputs", () => {
  assert.ok(validLabels(undefined, [A]));
  assert.ok(validLabels({ [A]: "Grant" }, [A, B]));
  assert.ok(!validLabels({ [B]: "Grant" }, [A]));
  assert.ok(!validLabels({ [A.toUpperCase().replace("0X", "0x")]: "x" }, [A]));
  assert.ok(!validLabels({ [A]: " padded " }, [A]));
  assert.ok(!validLabels({ [A]: "" }, [A]));
  assert.ok(!validLabels([], [A]));
});

test("CSV export includes labels and neutralises formulas", () => {
  const csv = historyCsv(
    [
      {
        kind: "stealth",
        state: "included",
        from: A,
        to: B,
        value: "100000000000000",
        maxFee: "2000000000000000",
        hash: "0x" + "11".repeat(32),
        createdAt: Date.UTC(2026, 11, 29, 9, 0, 0),
      },
    ],
    { [A]: '=HYPERLINK("x")', [B]: "Rent, December" },
    "https://explorer.example",
  );
  const [head, row] = csv.trim().split("\r\n");
  assert.ok(head.startsWith("time_utc,type,state,from,from_label"));
  assert.ok(row.startsWith("2026-12-29T09:00:00.000Z,stealth spend,included,"));
  assert.ok(row.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(row.includes('"Rent, December"'));
  assert.ok(row.includes(",0.0001,0.002,"));
  assert.ok(row.endsWith("https://explorer.example/tx/0x" + "11".repeat(32)));
});

import { VaultEngine } from "../src/vault-engine.mjs";
import { seal, unseal } from "../src/core/vault.mjs";
import { CHAIN_HEX } from "../src/config.mjs";

// Public BIP-39 fixture, never use this phrase for funds.
const MNEMONIC = "test test test test test test test test test test test junk",
  PASSWORD = "fixture password only";
function engine() {
  const box = {};
  const e = new VaultEngine({
    rpc: async (m) => (m === "eth_chainId" ? CHAIN_HEX : "0x10"),
    persist: async (env) => {
      box.envelope = env;
    },
  });
  return { e, box };
}

test("labels persist in the encrypted wallet and roll back on storage failure", async () => {
  const { e, box } = engine();
  await e.create(PASSWORD, MNEMONIC);
  const o = await e.generate();
  assert.equal(
    await e.setLabel(o.address, " Client  invoice "),
    "Client invoice",
  );
  assert.equal(e.summary().labels[o.address.toLowerCase()], "Client invoice");
  assert.ok(!JSON.stringify(box.envelope).includes("Client invoice"));
  await assert.rejects(e.setLabel(A, "x"), /receiving accounts/);
  const save = e.persist;
  e.persist = async () => {
    throw Error("Storage unavailable");
  };
  await assert.rejects(e.setLabel(o.address, "Other"), /Storage unavailable/);
  assert.equal(e.summary().labels[o.address.toLowerCase()], "Client invoice");
  e.persist = save;
  e.lock();
  const restored = await e.unlock(box.envelope, PASSWORD);
  assert.equal(restored.labels[o.address.toLowerCase()], "Client invoice");
  assert.equal(await e.setLabel(o.address, ""), "");
  assert.deepEqual(e.summary().labels, {});
  e.lock();
});

test("a backup with a label for a foreign address is rejected", async () => {
  const { e, box } = engine();
  await e.create(PASSWORD, MNEMONIC);
  await e.generate();
  const payload = await unseal(box.envelope, PASSWORD);
  e.lock();
  payload.labels = { [B]: "Not mine" };
  await assert.rejects(
    e.unlock(await seal(payload, PASSWORD), PASSWORD),
    /malformed wallet backup/,
  );
});
