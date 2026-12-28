import { chromium } from "playwright";
import { mkdtemp, rm, readdir, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const profile = await mkdtemp(join(tmpdir(), "ghost-railgun-browser-"));
const requests = [],
  errors = [];
let context,
  checks = 0;
const check = async (name, fn) => {
  await fn();
  checks++;
  console.log("PASS", name);
};
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-extensions-except=" + resolve("dist"),
      "--load-extension=" + resolve("dist"),
    ],
  });
  context.on("request", (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const base = "chrome-extension://" + new URL(worker.url()).host;
  await page.goto(base + "/wallet.html");
  const action = (action, ...args) =>
    page.evaluate(
      async ({ action, args }) =>
        chrome.runtime.sendMessage({ target: "ui", action, args }),
      { action, args },
    );
  await action(
    "create",
    "railgun browser fixture password",
    "test test test test test test test test test test test junk",
    1,
  );
  await page.reload();
  await page.getByRole("button", { name: "RAILGUN", exact: true }).click();
  await check(
    "RAILGUN screen exposes the actual inactive chain status",
    async () => {
      await page
        .getByRole("heading", { name: "Private funding with RAILGUN" })
        .waitFor();
      assert.equal(
        await page
          .getByRole("button", { name: "Connect private balance" })
          .isDisabled(),
        true,
      );
      const r = await action("railgunStatus");
      assert.equal(r.result.enabled, false);
      assert.equal(r.result.balance, null);
    },
  );
  await check(
    "six stages visualize shielding, private balance, broadcaster withdrawal and GHOST spending",
    async () => {
      assert.equal(await page.getByRole("tab").count(), 6);
      await page.getByRole("tab", { name: "4. Withdraw" }).click();
      await page
        .getByRole("tabpanel")
        .getByText(/broadcaster submits the withdrawal/)
        .waitFor();
      assert.equal(
        await page
          .getByRole("button", { name: "Connect private balance" })
          .isDisabled(),
        true,
      );
    },
  );
  await check(
    "forged UI requests cannot activate or transact on an unapproved network",
    async () => {
      for (const method of [
        "railgunConnect",
        "railgunSync",
        "railgunPrepare",
      ]) {
        const r = await action(method, {
          kind: "unshield",
          amount: "1",
          maxFee: "1",
          destination: "0x0000000000000000000000000000000000001234",
        });
        assert.equal(r.ok, false);
        assert.match(r.error.message, /not activated/);
      }
      assert.equal(requests.length, 0);
    },
  );
  await check(
    "mobile private-funding view fits and remains disabled after navigation",
    async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.getByRole("tab", { name: "6. Spend with GHOST" }).click();
      assert.equal(
        await page
          .getByRole("button", { name: "Connect private balance" })
          .isDisabled(),
        true,
      );
    },
  );
  const asset = (await readdir("dist/assets")).find(
    (n) => n.startsWith("railgun-sdk-") && n.endsWith(".js"),
  );
  await check(
    "the packaged official SDK loads under the production extension CSP",
    async () => {
      const names = await page.evaluate(
        async (url) => Object.keys(await import(url)),
        base + "/assets/" + asset,
      );
      assert.ok(names.includes("openRailgunLocal"));
      assert.ok(names.includes("createRailgunSession"));
    },
  );
  await check(
    "the pinned broadcaster SDK exposes its submission API without starting networking",
    async () => {
      const result = await page.evaluate(
        async (url) => {
          const sdk = await import(url);
          const waku = await sdk.loadRailgunBroadcaster();
          return {
            started: waku.WakuBroadcasterClient.isStarted(),
            create: typeof waku.BroadcasterTransaction.create,
          };
        },
        base + "/assets/" + asset,
      );
      assert.deepEqual(result, { started: false, create: "function" });
    },
  );
  await check(
    "the real SDK creates, encrypts and restores a private wallet entirely offline",
    async () => {
      const result = await page.evaluate(
        async (url) => {
          const sdk = await import(url);
          let record;
          const mnemonic =
            "test test test test test test test test test test test junk";
          const first = await sdk.openRailgunLocal({
            mnemonic,
            persist: async (r) => {
              record = r;
            },
          });
          const address = first.wallet.railgunAddress;
          await new Promise((res, rej) =>
            first.db.put("qa-private-record", "PRIVATE-DB-SENTINEL", (e) =>
              e ? rej(e) : res(),
            ),
          );
          const raw = await new Promise((res, rej) =>
            first.db.backend.get(
              "qa-private-record",
              { asBuffer: true },
              (e, v) => (e ? rej(e) : res(v)),
            ),
          );
          const encrypted =
            !new TextDecoder().decode(raw).includes("PRIVATE-DB-SENTINEL") &&
            raw[0] === 1;
          await first.close();
          const second = await sdk.openRailgunLocal({
            mnemonic,
            record,
            persist: async (r) => {
              record = r;
            },
          });
          const restored = second.wallet.railgunAddress === address;
          const plaintext = await new Promise((res, rej) =>
            second.db.get("qa-private-record", { asBuffer: false }, (e, v) =>
              e ? rej(e) : res(v),
            ),
          );
          await second.close();
          return {
            prefix: address.slice(0, 3),
            encrypted,
            restored,
            decrypted: plaintext === "PRIVATE-DB-SENTINEL",
          };
        },
        base + "/assets/" + asset,
      );
      assert.deepEqual(result, {
        prefix: "0zk",
        encrypted: true,
        restored: true,
        decrypted: true,
      });
    },
  );
  await check(
    "local setup and exploration make no external API requests",
    async () => {
      assert.deepEqual(requests, []);
      assert.deepEqual(errors, []);
    },
  );
  await check(
    "explicit locking terminates the offscreen vault and refuses private funding",
    async () => {
      await action("lock");
      const result = await action("status");
      assert.equal(result.result.locked, true);
      assert.equal(
        await page.evaluate(() => chrome.offscreen.hasDocument()),
        false,
      );
      const denied = await action("railgunConnect");
      assert.equal(denied.ok, false);
    },
  );
  await mkdir("artifacts/railgun-browser", { recursive: true });
  await writeFile(
    "artifacts/railgun-browser/results.json",
    JSON.stringify(
      { checks, externalRequests: requests.length, errors },
      null,
      2,
    ) + "\n",
  );
  console.log(checks + " RAILGUN browser checks passed");
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
