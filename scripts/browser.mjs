import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { FACTORY_CODE_HASH } from "../src/account.mjs";
import { toHex, keccak256 } from "viem";
const base = process.env.BASE_URL || "http://127.0.0.1:19041/",
  dir = process.env.ARTIFACT_DIR || "/home/ops/output/ghost/browser";
await mkdir(dir, { recursive: true });
let checks = 0;
const check = (condition, label) => {
  assert.ok(condition, label);
  checks++;
};
const errors = [],
  failed = [];
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox"],
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1050 },
    acceptDownloads: true,
    permissions: ["clipboard-read", "clipboard-write"],
    reducedMotion: "reduce",
  });
  await context.addInitScript(() => {
    window.__calls = [];
    window.__chain = "0x1";
    window.__handlers = {};
    window.ethereum = {
      on: (n, f) => (__handlers[n] = f),
      removeListener: (n) => delete __handlers[n],
      request: async (q) => {
        __calls.push(q);
        if (q.method === "eth_requestAccounts" || q.method === "eth_accounts")
          return ["0x" + "11".repeat(20)];
        if (q.method === "eth_chainId") return __chain;
        if (q.method === "eth_call") return "0x";
        if (q.method === "eth_estimateGas") return "0x32000";
        if (q.method === "eth_sendTransaction")
          throw Object.assign(Error("Test rejection"), { code: 4001 });
        throw Error("unexpected " + q.method);
      },
    };
  });
  const p = await context.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (
      r.status() >= 400 &&
      !r.url().includes("rpc.hegota") &&
      r.url() !== new URL("rpc", base).href
    )
      failed.push(r.url());
  });
  p.on("dialog", (d) => d.accept());
  let balances = "0x0",
    code = "0x",
    simulationMode = "unavailable",
    releaseSimulation,
    simulationStarted,
    networkCalls = [];
  const factory =
    "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
  check(
    keccak256(factory) === FACTORY_CODE_HASH,
    "fixture factory hash matches pinned code",
  );
  await p.route("https://rpc.hegota-devnet-0.ethpandaops.io/**", (route) =>
    route.continue(),
  );
  await p.route(new URL("rpc", base).href, async (route) => {
    const q = route.request().postDataJSON();
    networkCalls.push(q);
    let result;
    if (q.method === "eth_chainId") result = "0x2a0f1895";
    else if (q.method === "eth_blockNumber") result = "0x9000";
    else if (q.method === "eth_getBalance") result = balances;
    else if (q.method === "eth_getCode")
      result = q.params[0].toLowerCase().includes("4e59b448") ? factory : code;
    else if (q.method === "eth_getTransactionCount") result = "0x0";
    else if (q.method === "eth_getLogs") result = [];
    else if (q.method === "eth_getTransactionReceipt") result = null;
    else if (q.method === "eth_simulateV1") {
      if (simulationMode === "unavailable") {
        await route.fulfill({ status: 406, body: "Not Acceptable" });
        return;
      }
      const frames = q.params[0].blockStateCalls[0].calls[0].frames
        .map(() => ({ status: "0x1", gasUsed: "0x10" }));
      if (simulationMode === "partial") frames.pop();
      if (simulationMode === "delayed") {
        await new Promise((resolve) => {
          releaseSimulation = resolve;
          simulationStarted();
        });
      }
      await route.fulfill({ json: {
        jsonrpc: "2.0", id: q.id,
        result: [{ calls: [{ frameReceipts: frames }] }],
      } });
      return;
    } else if (q.method === "eth_sendRawTransaction") {
      await route.fulfill({
        json: {
          jsonrpc: "2.0",
          id: q.id,
          error: { code: -32000, message: "research prefix rejected" },
        },
      });
      return;
    } else throw Error("Unexpected RPC " + q.method);
    await route.fulfill({ json: { jsonrpc: "2.0", id: q.id, result } });
  });
  await p.goto(base);
  check((await p.title()).includes("GHOST"), "project has its own brand");
  check(
    (await p.evaluate(() => __calls.length)) === 0 && networkCalls.length === 0,
    "no wallet/RPC access before a user action",
  );
  check(
    (await p.locator(".risk-banner").textContent()).includes(
      "linking that output",
    ),
    "spend-time linkability is visible before creating keys",
  );
  await p.screenshot({ path: dir + "/ghost-desktop.png", fullPage: true });
  await p.locator("#create").click();
  await p.waitForFunction(
    () => document.querySelector("#identity-badge").textContent === "PQ ONLY",
  );
  check(
    (await p.locator("#meta").inputValue()).length === 2608,
    "actual 1,303-byte public meta-address generated",
  );
  check(
    await p.evaluate(
      () => localStorage.length === 0 && sessionStorage.length === 0,
    ),
    "secret identity is not persisted in browser storage",
  );
  check(
    await p.locator("#mode").isDisabled(),
    "policy cannot silently change for an existing identity",
  );
  await p.locator("#copy-meta").click();
  check(
    (await p.evaluate(() => navigator.clipboard.readText())).length === 2608,
    "public meta-address copies",
  );
  await p.locator("#backup-password").fill("short");
  await p.locator("#backup").click();
  await p.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("12–256"),
  );
  check(
    !(await p.locator("#backup-status").textContent()).includes(
      "exported this session",
    ) || (await p.locator("#backup-status").textContent()).startsWith("Not"),
    "weak passphrase is rejected",
  );
  await p.locator("#backup-password").fill("test-only research passphrase");
  const downloadPromise = p.waitForEvent("download");
  await p.locator("#backup").click();
  const download = await downloadPromise,
    backupPath = dir + "/browser-test-encrypted.ghost";
  await download.saveAs(backupPath);
  await p.waitForFunction(() =>
    document
      .querySelector("#backup-status")
      .textContent.startsWith("Encrypted"),
  );
  check(
    (await p.locator("#backup-password").inputValue()) === "",
    "backup passphrase clears after export",
  );
  await p.locator("#open-receive").click();
  await p.locator("#generate").click();
  await p.waitForFunction(
    () => !document.querySelector("#receive-details").hidden,
  );
  const first = await p.locator("#output-address").textContent();
  check(/^0x[0-9a-f]{40}$/i.test(first), "receiving address is computed");
  check(
    (await p.locator("#output-list").textContent()).includes("Owned"),
    "recipient scanner recognizes its full address",
  );
  await p.locator("#copy-address").click();
  check(
    (await p.evaluate(() => navigator.clipboard.readText())) === first,
    "exact output address copies",
  );
  const envelopePromise = p.waitForEvent("download");
  await p.locator("#export-envelope").click();
  await envelopePromise;
  await p.locator("#connect").click();
  await p.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("another network"),
  );
  await p.locator("#fund").click();
  await p.waitForFunction(() =>
    document
      .querySelector("#status")
      .textContent.includes("Switch your wallet"),
  );
  check(
    (await p.evaluate(
      () => __calls.filter((x) => x.method === "eth_sendTransaction").length,
    )) === 0,
    "mainnet wallet funding is blocked",
  );
  await p.evaluate(() => (window.__chain = "0x2a0f1895"));
  await p.locator("#fund").click();
  await p.locator("#fund-dialog").waitFor({ state: "visible" });
  check(
    await p.locator("#confirm-fund").isDisabled(),
    "funding consent is required",
  );
  check(
    (await p.locator("#fund-review").textContent()).includes(first),
    "funding review binds exact receiving account",
  );
  await p.locator("#fund-consent").check();
  await p.locator("#confirm-fund").click();
  await p.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("Test rejection"),
  );
  check(
    (await p.evaluate(
      () => __calls.filter((x) => x.method === "eth_sendTransaction").length,
    )) === 1,
    "wallet rejection makes exactly one funding request",
  );
  await p.locator("nav [data-tab=spend]").click();
  await p.locator("#destination").fill("0x" + "22".repeat(20));
  await p.locator("#prepare").click();
  await p.waitForFunction(() =>
    document.querySelector("#status").textContent.includes("Insufficient"),
  );
  check(
    await p.locator("#plan-details").isHidden(),
    "unfunded output cannot produce an actionable spend plan",
  );
  balances = toHex(10000000000000000n);
  await p.locator("#prepare").click();
  await p.waitForFunction(
    () => !document.querySelector("#plan-details").hidden,
  );
  check(
    (await p.locator("#local-proof").textContent()).includes("5,646"),
    "actual PQ signature verifies in browser worker",
  );
  check(
    (await p.locator("#frame-list li").count()) === 4,
    "first-spend plan includes proof, deploy, verify and sender frames",
  );
  check(
    await p.locator("#broadcast").isDisabled(),
    "spend consent is required",
  );
  await p.locator("#simulate").click();
  await p.waitForFunction(() =>
    document.querySelector("#simulation-status").textContent.includes("406"),
  );
  check(
    (await p.locator("#simulation-status").textContent()).includes(
      "No spendability result",
    ),
    "unavailable simulation is not shown as successful",
  );
  simulationMode = "partial";
  await p.locator("#simulate").click();
  await p.waitForFunction(() =>
    document.querySelector("#simulation-status").textContent.includes("count does not match"),
  );
  check(
    !(await p.locator("#simulation-status").textContent()).includes("simulated successfully"),
    "partial frame evidence cannot establish full-plan simulation success",
  );
  simulationMode = "complete";
  await p.locator("#simulate").click();
  await p.waitForFunction(() =>
    document.querySelector("#simulation-status").textContent.includes("All planned frames simulated successfully"),
  );
  check(
    (await p.locator("#simulation-status").textContent()).includes("No transaction was submitted"),
    "complete simulation is explicitly distinct from transaction inclusion",
  );
  check(
    networkCalls.filter((q) => q.method === "eth_sendRawTransaction").length === 0,
    "simulation never submits a transaction",
  );
  simulationMode = "delayed";
  const started = new Promise((resolve) => { simulationStarted = resolve; });
  await p.locator("#simulate").click();
  await started;
  await p.locator("#destination").fill("0x" + "33".repeat(20));
  releaseSimulation();
  await p.waitForFunction(() => !document.querySelector("#prepare").disabled);
  check(
    (await p.locator("#simulation-status").textContent()) === "No network simulation for the current inputs.",
    "delayed simulation evidence is discarded after spend inputs change",
  );
  check(
    await p.locator("#plan-details").isHidden(),
    "editing destination invalidates the signed plan",
  );
  await p.locator("#prepare").click();
  await p.waitForFunction(
    () => !document.querySelector("#plan-details").hidden,
  );
  await p.locator("#spend-consent").check();
  await p.locator("#broadcast").click();
  await p.waitForFunction(() =>
    document
      .querySelector("#spend-result")
      .textContent.includes("RPC rejected"),
  );
  check(
    networkCalls.filter((q) => q.method === "eth_sendRawTransaction").length ===
      1,
    "spend is submitted exactly once without retries",
  );
  await p.locator("#check-receipt").click();
  await p.waitForFunction(() =>
    document
      .querySelector("#spend-result")
      .textContent.includes("Not included"),
  );
  check(
    (await p.locator("#spend-result").textContent()).includes("not a receipt"),
    "hash/pending result never claims inclusion",
  );
  await p.locator("nav [data-tab=identity]").click();
  await p.locator("#clear-session").click();
  await p.waitForFunction(
    () =>
      document.querySelector("#identity-badge").textContent === "NOT CREATED",
  );
  check(
    (await p.locator("#meta").inputValue()) === "",
    "clearing releases displayed identity",
  );
  await p.locator(".restore-block summary").first().click();
  await p.locator("#restore-file").setInputFiles(backupPath);
  await p.locator("#restore-password").fill("test-only research passphrase");
  await p.locator("#restore").click();
  await p.waitForFunction(
    () => document.querySelector("#identity-badge").textContent === "PQ ONLY",
  );
  check(
    (await p.locator("#meta").inputValue()).length === 2608,
    "encrypted backup restores the research identity",
  );
  check(
    (await p.locator("#restore-password").inputValue()) === "",
    "restore passphrase clears",
  );
  await p.locator("nav [data-tab=evidence]").click();
  check(
    (await p.locator("#tab-evidence").textContent()).includes(
      "no deploy frame or paymaster",
    ),
    "upstream measurements are scoped correctly",
  );
  check(
    (await p.locator("#tab-evidence").textContent()).includes(
      "Not implemented or measured",
    ),
    "sponsored flow is not misrepresented",
  );
  for (const width of [320, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: 950 });
    for (const section of ["identity", "receive", "spend", "evidence"]) {
      await p.locator(`nav [data-tab=${section}]`).click();
      check(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "no horizontal overflow at " + width + " " + section,
      );
    }
    if (width === 390) {
      await p.locator("nav [data-tab=identity]").click();
      await p.screenshot({ path: dir + "/ghost-mobile.png", fullPage: true });
    }
  }
  check(errors.length === 0, "no browser errors: " + errors.join(";"));
  check(
    failed.length === 0,
    "no failed application assets: " + failed.join(";"),
  );
  await writeFile(
    dir + "/results.json",
    json({
      base,
      checks,
      errors,
      failedAssets: failed,
      scope:
        "Browser cryptography is real. Wallet, balances and RPC submission responses are simulated; no public-chain writes.",
      verifiedAt: new Date().toISOString(),
    }),
  );
  console.log(JSON.stringify({ checks, base, errors, failedAssets: failed }));
  await context.close();
} finally {
  await browser.close();
}
function json(v) {
  return JSON.stringify(v, null, 2);
}
