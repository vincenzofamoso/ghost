import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import {
  mkdtemp,
  rm,
  mkdir,
  cp,
  readdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { RPC_URL } from "../src/config.mjs";
// A separate copy points only at an isolated local chain. Production dist/ and
// its release archive remain unchanged. Never inject a signer into a live RPC.
const out = resolve("artifacts/transfer-extension"),
  profile = await mkdtemp(join(tmpdir(), "ghost-transfer-"));
await rm(out, { recursive: true, force: true });
await cp("dist", out, { recursive: true });
const portServer = createServer();
await new Promise((r) => portServer.listen(0, "127.0.0.1", r));
const port = portServer.address().port;
await new Promise((r) => portServer.close(r));
const rpcURL = "http://127.0.0.1:" + port;
async function patch(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await patch(p);
    else if (/\.(js|json)$/.test(e.name)) {
      const s = await readFile(p, "utf8");
      await writeFile(p, s.replaceAll(RPC_URL, rpcURL));
    }
  }
}
await patch(out);
const node = spawn(
  process.env.ANVIL_BIN || "anvil",
  [
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--chain-id",
    "705632405",
    "--silent",
  ],
  { stdio: "ignore" },
);
let nodeError;
node.on("error", (e) => {
  nodeError = e;
});
let context;
const requests = [];
let count = 0;
const rpc = async (method, params = []) => {
  requests.push(method);
  const r = await fetch(rpcURL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw Error(j.error.message);
  return j.result;
};
const site = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html");
  res.end(
    "<!doctype html><title>Local dapp fixture</title><h1>Local transaction fixture</h1>",
  );
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + site.address().port;
const check = async (name, fn) => {
  await fn();
  count++;
  console.log("PASS", name);
};
const call = (page, action, ...args) =>
  page.evaluate(
    async ({ action, args }) => {
      const r = await chrome.runtime.sendMessage({
        target: "ui",
        action,
        args,
      });
      if (!r.ok) throw Error(r.error.message);
      return r.result;
    },
    { action, args },
  );
try {
  for (let i = 0; i < 60; i++) {
    if (nodeError) throw nodeError;
    try {
      await rpc("eth_chainId");
      break;
    } catch {
      await sleep(100);
      if (i === 59) throw Error("Local Anvil did not start");
    }
  }
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-extensions-except=" + out,
      "--load-extension=" + out,
    ],
  });
  const sw =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker")),
    base = "chrome-extension://" + new URL(sw.url()).host + "/wallet.html";
  const wallet = await context.newPage();
  await wallet.goto(base);
  await wallet
    .getByRole("button", { name: "Create / import wallet" })
    .waitFor();
  const password = "isolated browser fixture";
  await call(
    wallet,
    "create",
    password,
    "test test test test test test test test test test test junk",
    1,
  );
  await wallet.reload();
  const to = "0x0000000000000000000000000000000000001234";
  await check("funding balance loads on open without a manual refresh", () =>
    wallet.getByText("10000 ETH", { exact: true }).waitFor({ timeout: 15000 }),
  );
  await check("new payments are checked automatically on open", async () => {
    await wallet
      .locator("[data-autoscan]")
      .filter({ hasText: /Up to date|automatically/ })
      .waitFor({ timeout: 60000 });
    const state = await wallet
      .locator("[data-autoscan]")
      .getAttribute("data-state");
    assert.equal(state, "done");
  });
  await check("identity fingerprint and signing meter are shown", async () => {
    const fp = await wallet.locator(".fingerprint-value").innerText();
    if (!/^[0-9A-F]{4}( · [0-9A-F]{4}){3}$/.test(fp))
      throw Error("Unexpected fingerprint " + fp);
    await wallet.getByText("0 of 100 signing slots used").waitFor();
    await wallet.getByRole("button", { name: "Copy payment link" }).waitFor();
  });
  await check(
    "repeated wrong passwords slow down unlock attempts",
    async () => {
      await call(wallet, "lock");
      for (let i = 0; i < 3; i++)
        await assert.rejects(
          call(wallet, "unlock", "definitely the wrong password"),
          /could not be unlocked/,
        );
      await assert.rejects(
        call(wallet, "unlock", password),
        /Too many incorrect passwords/,
      );
      const { unlockGuard } = await wallet.evaluate(() =>
        chrome.storage.local.get("unlockGuard"),
      );
      assert.equal(unlockGuard.failures, 3);
      assert.ok(unlockGuard.blockedUntil > Date.now());
      // Fast-forward the wait instead of sleeping in the test.
      await wallet.evaluate(() =>
        chrome.storage.local.set({
          unlockGuard: { failures: 3, blockedUntil: 0 },
        }),
      );
      await call(wallet, "unlock", password);
      const after = await wallet.evaluate(() =>
        chrome.storage.local.get("unlockGuard"),
      );
      assert.equal(after.unlockGuard.failures, 0);
      const s = await call(wallet, "status");
      assert.equal(s.locked, false);
      assert.ok(s.deadline > Date.now());
      const manifest = await wallet.evaluate(() =>
        chrome.runtime.getManifest(),
      );
      assert.ok(manifest.permissions.includes("idle"));
      await wallet.reload();
    },
  );
  await check("auto-lock time can be changed and is enforced", async () => {
    await wallet.locator("#auto-lock").selectOption("15");
    await wallet.getByText("locks after 15 minutes").waitFor();
    const s = await wallet.evaluate(() =>
      chrome.runtime.sendMessage({ target: "ui", action: "status" }),
    );
    const left = (s.result?.deadline ?? 0) - Date.now();
    if (
      s.result?.autoLockMinutes !== 15 ||
      left < 14 * 60000 ||
      left > 15 * 60000
    )
      throw Error("Auto-lock deadline not updated: " + left);
    await wallet.reload();
    if ((await wallet.locator("#auto-lock").inputValue()) !== "15")
      throw Error("Auto-lock choice did not persist");
  });
  await wallet.getByRole("button", { name: "Refresh balances" }).click();
  await check(
    "funding account balance reads through the real extension worker",
    async () => {
      await wallet.getByText("10000 ETH", { exact: true }).waitFor();
    },
  );
  await wallet.getByRole("button", { name: "Send ETH", exact: true }).click();
  await check("destination check blocks a broken checksum", async () => {
    // EIP-55 test vector with one letter's case flipped
    await wallet
      .getByLabel("Destination address")
      .fill("0x52908400098527886E0F7030069857D2E4169Ee7");
    await wallet
      .getByText("do not match this address's checksum", { exact: false })
      .waitFor();
    await wallet.getByLabel("Amount (ETH)").fill("0.001");
    await wallet.getByRole("button", { name: "Review transaction" }).click();
    await wallet.waitForTimeout(300);
    assert.equal(
      await wallet.getByRole("button", { name: "Approve transaction" }).count(),
      0,
    );
  });
  await wallet.getByLabel("Destination address").fill(to);
  await wallet.getByText("New address", { exact: false }).waitFor();
  await wallet.getByLabel("Amount (ETH)").fill("0.001");
  await wallet.getByRole("button", { name: "Review transaction" }).click();
  await check("review does not broadcast", async () => {
    await wallet.getByRole("button", { name: "Approve transaction" }).waitFor();
    assert.equal(
      BigInt(
        await rpc("eth_getTransactionCount", [
          "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
          "pending",
        ]),
      ),
      0n,
    );
    assert.equal(await rpc("eth_getBalance", [to, "latest"]), "0x0");
  });
  await wallet.getByRole("button", { name: "Approve transaction" }).click();
  await check("approved transfer reaches the isolated EVM", async () => {
    await wallet.getByText("SUBMITTED", { exact: true }).waitFor();
    assert.equal(
      BigInt(await rpc("eth_getBalance", [to, "latest"])),
      1000000000000000n,
    );
  });
  await wallet
    .getByRole("button", { name: "Check transaction inclusion" })
    .click();
  await check("receipt is reconciled against its canonical block", async () => {
    await wallet.getByText("INCLUDED", { exact: true }).waitFor();
  });
  await check("recent destinations fill the send form", async () => {
    await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
    await wallet.getByRole("button", { name: "Send ETH", exact: true }).click();
    await wallet.getByRole("button", { name: "Send to " + to }).click();
    assert.equal(
      (
        await wallet.getByLabel("Destination address").inputValue()
      ).toLowerCase(),
      to,
    );
    await wallet
      .getByText("You have sent to this address before", { exact: false })
      .waitFor();
    await wallet.getByRole("button", { name: "History", exact: true }).click();
  });
  const dapp = await context.newPage();
  await dapp.goto(origin);
  await dapp.waitForFunction(() => window.ghost);
  let next = context.waitForEvent("page");
  await dapp.evaluate(() => {
    window.result = window.ghost.request({ method: "eth_requestAccounts" });
    window.result.catch(() => {});
  });
  let review = await next;
  await review.getByRole("button", { name: "Connect website" }).click();
  const [from] = await dapp.evaluate(() => window.result);
  await review.close();
  next = context.waitForEvent("page");
  await dapp.evaluate(
    ({ from, to }) => {
      window.result = window.ghost.request({
        method: "eth_sendTransaction",
        params: [{ from, to, value: "0x38d7ea4c68000" }],
      });
      window.result.catch(() => {});
    },
    { from, to },
  );
  review = await next;
  await review.getByRole("button", { name: "Approve request" }).waitFor();
  await review.getByRole("button", { name: "Approve request" }).click();
  await check(
    "website transaction is independently reviewed and signed",
    async () => {
      const hash = await dapp.evaluate(() => window.result);
      assert.match(hash, /^0x[0-9a-f]{64}$/);
      assert.equal(
        BigInt(await rpc("eth_getBalance", [to, "latest"])),
        2000000000000000n,
      );
    },
  );
  await review.close();
  next = context.waitForEvent("page");
  await dapp.evaluate(
    ({ from, to }) => {
      window.result = window.ghost
        .request({
          method: "eth_sendTransaction",
          params: [{ from, to, value: "0x1" }],
        })
        .then(
          () => 0,
          (e) => e.code,
        );
    },
    { from, to },
  );
  review = await next;
  await review.getByRole("button", { name: "Reject request" }).click();
  await check("rejected transfer never reaches the chain", async () => {
    assert.equal(await dapp.evaluate(() => window.result), 4001);
    assert.equal(
      BigInt(await rpc("eth_getBalance", [to, "latest"])),
      2000000000000000n,
    );
  });
  await review.close();
  await wallet.reload();
  await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
  await wallet.getByRole("button", { name: "New receiving address" }).click();
  await wallet.getByRole("button", { name: "Save envelope" }).waitFor();
  await check("receiving accounts link to the Hegota explorer", async () => {
    const link = wallet
      .getByRole("link", { name: /on the Hegota explorer$/ })
      .first();
    const href = await link.getAttribute("href");
    const s = await call(wallet, "status");
    assert.ok(
      s.wallet.outputs.some(
        (o) =>
          href ===
          "https://dora.hegota-devnet-0.ethpandaops.io/address/" + o.address,
      ),
    );
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.match(await link.getAttribute("rel"), /noopener/);
  });
  await check("receiving accounts take private labels", async () => {
    await wallet
      .getByLabel(/^Label for /)
      .first()
      .fill("Client invoice");
    await wallet.getByRole("button", { name: "Add label" }).first().click();
    await wallet.getByRole("heading", { name: "Client invoice" }).waitFor();
  });
  await check("history exports as CSV with labels", async () => {
    await wallet
      .getByRole("button", { name: "History", exact: true })
      .click()
      .catch(() => {});
    const s = await call(wallet, "status");
    if (!s.wallet.history.length) throw Error("No history to export");
    await wallet.evaluate(() => {
      window.__csv = null;
      const orig = URL.createObjectURL;
      URL.createObjectURL = (b) => {
        b.text().then((t) => (window.__csv = t));
        return orig(b);
      };
    });
    const opened = await wallet
      .getByRole("button", { name: "Export CSV" })
      .isVisible()
      .catch(() => false);
    if (!opened) {
      await wallet
        .getByRole("button", { name: /transaction history/i })
        .first()
        .click();
    }
    await wallet.getByRole("button", { name: "Export CSV" }).click();
    const csv = await wallet.waitForFunction(() => window.__csv);
    const t = await csv.jsonValue();
    if (
      !t.startsWith("time_utc,type,state,from") ||
      t.trim().split("\r\n").length < 2
    )
      throw Error("Unexpected CSV");
    await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
  });
  const before = await call(wallet, "status"),
    backup = await call(wallet, "backup");
  await call(wallet, "reset", password);
  await call(wallet, "restore", backup, password);
  const after = await call(wallet, "status");
  await check(
    "encrypted backup restores funding account, envelopes and history",
    async () => {
      assert.equal(after.wallet.address, before.wallet.address);
      assert.deepEqual(after.wallet.outputs, before.wallet.outputs);
      assert.deepEqual(after.wallet.labels, before.wallet.labels);
      assert.equal(Object.values(after.wallet.labels)[0], "Client invoice");
      assert.equal(after.wallet.history.length, 2);
      assert.deepEqual(after.permissions, []);
    },
  );
  await check(
    "guided practice funding prepares the selected account and still requires approval",
    async () => {
      await call(wallet, "reconcile");
      await wallet.reload();
      await wallet.getByRole("button", { name: "Learn", exact: true }).click();
      await wallet
        .getByRole("tab", { name: "2. Receive", exact: true })
        .click();
      await wallet
        .getByRole("button", { name: "Create fresh receiving address" })
        .click();
      const s = await call(wallet, "status");
      const selected = s.wallet.outputs.at(-1).address;
      await wallet.getByRole("tab", { name: "3. Fund", exact: true }).click();
      await wallet
        .getByRole("button", { name: "Fund selected receiving account" })
        .click();
      assert.equal(
        await wallet.getByLabel("Destination address").inputValue(),
        selected,
      );
      await wallet.getByLabel("Amount (ETH)").fill("0.001");
      await wallet.getByRole("button", { name: "Review transaction" }).click();
      await wallet
        .getByText("This practice funding transfer creates a public link", {
          exact: false,
        })
        .waitFor();
      assert.equal(
        BigInt(await rpc("eth_getBalance", [selected, "latest"])),
        0n,
      );
    },
  );
  await check(
    "guide observes real receiving funds without claiming a stealth payment succeeded",
    async () => {
      await wallet.getByRole("button", { name: "Approve transaction" }).click();
      await wallet.getByText("SUBMITTED", { exact: true }).waitFor();
      await wallet.getByRole("button", { name: "Learn", exact: true }).click();
      await wallet
        .getByRole("button", { name: "Refresh journey balances" })
        .click();
      await wallet
        .getByText("Receiving balance observed", { exact: true })
        .waitFor();
      await wallet
        .getByText("Observed receiving balance: 0.001 ETH", { exact: true })
        .waitFor();
      await wallet
        .getByRole("tab", { name: "4. Discover", exact: true })
        .click();
      await wallet.getByRole("button", { name: "Scan announcements" }).click();
      await wallet
        .getByText("Latest scan found 0 new payment(s)", { exact: false })
        .waitFor();
      await wallet.getByRole("tab", { name: "6. Verify", exact: true }).click();
      await wallet
        .getByText("No stealth receipt yet", { exact: true })
        .waitFor();
    },
  );
  await check(
    "guided stealth review displays the real unsigned frames and rejection uses no signing slot",
    async () => {
      await rpc("anvil_setCode", [
        "0x4e59b44847b379578588920cA78FbF26c0B4956C",
        "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3",
      ]);
      const before = await call(wallet, "status");
      await wallet.getByRole("tab", { name: "5. Spend", exact: true }).click();
      await wallet
        .getByRole("button", { name: "Prepare a spend from this account" })
        .click();
      await wallet.getByLabel("Destination address").fill(to);
      await wallet.getByLabel("Amount (ETH)").fill("0.0001");
      await wallet.getByLabel("Maximum fee (ETH)").fill("0.0002");
      await wallet.getByRole("button", { name: "Review transaction" }).click();
      await wallet
        .getByRole("heading", {
          name: "Actual prepared frames · not yet submitted",
        })
        .waitFor();
      assert.equal(await wallet.locator(".frame-list li").count(), 4);
      await wallet
        .getByText("Unsigned plan prepared.", { exact: false })
        .waitFor();
      await wallet
        .getByText(
          "Spending reveals the claim key and links this spent output",
          { exact: false },
        )
        .waitFor();
      assert.equal(
        (await call(wallet, "status")).wallet.signatures,
        before.wallet.signatures,
      );
      await wallet.getByRole("button", { name: "Reject", exact: true }).click();
      const after = await call(wallet, "status");
      assert.equal(after.wallet.signatures, before.wallet.signatures);
      assert.equal(after.wallet.history.length, before.wallet.history.length);
    },
  );
  await writeFile(
    "artifacts/transfers-results.json",
    JSON.stringify(
      { checks: count, network: "isolated local EVM", productionBroadcasts: 0 },
      null,
      2,
    ),
  );
  console.log(count + " transfer and restore checks passed");
} finally {
  await context?.close();
  node.kill("SIGTERM");
  await new Promise((r) => site.close(r));
  await rm(profile, { recursive: true, force: true });
}
