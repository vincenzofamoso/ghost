import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright";

const server = await createServer({
  server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false },
  optimizeDeps: {
    noDiscovery: true,
    include: [
      "viem",
      "viem/accounts",
      "erc8441-ts",
      "@hypertree/core",
      "@noble/curves/secp256k1.js",
      "@noble/hashes/hmac.js",
      "@noble/hashes/sha2.js",
      "@noble/hashes/hkdf.js",
    ],
  },
});
await server.listen();
const base = server.resolvedUrls.local[0];
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage();
  // This suite cannot use a public RPC or any external resource.
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(base).origin
      ? route.continue()
      : route.abort(),
  );
  await page.goto(base + "lab.html");
  const result = await page.evaluate(async () => {
    const { GHOST_PROFILE, REFERENCE_PROFILE, PROFILES } =
      await import("/src/interop-profiles.mjs");
    const { seal, unseal } = await import("/src/vault.mjs");
    const worker = new Worker(
      new URL("/src/crypto-worker.mjs", location.origin),
      { type: "module" },
    );
    let id = 0,
      checks = 0;
    const waiters = new Map();
    worker.onmessage = ({ data }) => {
      const waiter = waiters.get(data.id);
      if (!waiter) return;
      waiters.delete(data.id);
      clearTimeout(waiter.timer);
      data.error
        ? waiter.reject(Error(data.error))
        : waiter.resolve(data.result);
    };
    const call = (action, args = {}) =>
      new Promise((resolve, reject) => {
        const next = ++id;
        const timer = setTimeout(() => {
          waiters.delete(next);
          reject(Error("Worker timed out"));
        }, 30000);
        waiters.set(next, { resolve, reject, timer });
        worker.postMessage({ id: next, action, args });
      });
    const check = (ok, why) => {
      if (!ok) throw Error(why);
      checks++;
    };
    const load = async (name) =>
      (await fetch(`/test/fixtures/interop/${name}.json`)).json();
    const pass = "public browser fixture password";
    try {
      const before = await call("create", { mode: 1 });
      const output = await call("generate");
      check(
        (await call("scan", { envelope: output.envelope })).address ===
          output.address,
        "GHOST worker discovers its original profile",
      );
      for (const [name, operation] of [
        ["derivation", "derivation"],
        ["frames", "frames"],
      ]) {
        for (const c of (await load(name)).cases) {
          const r = await call("interop", {
            profile: REFERENCE_PROFILE,
            operation,
            case: c,
          });
          check(r.ok, `${name} ${c.id}: ${r.code}`);
        }
      }
      const fx = await load("receipts"),
        p = PROFILES[REFERENCE_PROFILE];
      const context = {
        profile: p.id,
        network: p.network,
        provenance: p.provenance,
        chainId: p.chainId,
      };
      for (const c of fx.cases) {
        const r = await call("interop", {
          profile: p.id,
          operation: "receipt",
          record: { ...context, receipt: c.receipt },
          expect: {
            ...context,
            receipt: { ...fx.expect_defaults, ...c.expect, seen: c.seen ?? [] },
          },
          runtime: c.runtime_hex ?? fx.runtime.hex,
        });
        check(
          r.ok === (c.expected.verdict === "accept") &&
            r.code === c.expected.reason &&
            (c.expected.frame === undefined || r.frame === c.expected.frame),
          `receipt ${c.id}: ${r.code}`,
        );
      }
      const backup = await call("backup", { password: pass });
      const payload = await unseal(backup, pass);
      check(
        payload.profile === GHOST_PROFILE,
        "new backups record the original GHOST profile",
      );
      delete payload.profile;
      const legacy = await seal(payload, pass);
      const restored = await call("restore", {
        envelope: legacy,
        password: pass,
      });
      check(
        restored.identity.fingerprint === before.fingerprint &&
          restored.outputs[0].address === output.address,
        "legacy backup retains keys and address after reference checks",
      );
      const foreign = await seal(
        { ...payload, profile: REFERENCE_PROFILE },
        pass,
      );
      let refused = false;
      try {
        await call("restore", { envelope: foreign, password: pass });
      } catch {
        refused = true;
      }
      check(refused, "reference profile cannot replace a GHOST backup");
      const after = await unseal(
        await call("backup", { password: pass }),
        pass,
      );
      check(
        after.seed === payload.seed &&
          after.outputs[0].stealthAddress === output.address,
        "refused restore preserves the open identity and outputs",
      );
      let unknown = false;
      try {
        await call("interop", {
          profile: "unknown",
          operation: "frames",
          case: {},
        });
      } catch {
        unknown = true;
      }
      check(unknown, "unknown profile cannot select a fallback");
      return {
        checks,
        referenceCases: 68,
        walletProfile: GHOST_PROFILE,
        referenceProfile: REFERENCE_PROFILE,
        networkAccess: "local-only",
      };
    } finally {
      await call("clear");
      worker.terminate();
    }
  });
  assert.equal(result.referenceCases, 68);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
