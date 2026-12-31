import { chromium } from "playwright";
import {
  mkdtemp,
  rm,
  mkdir,
  writeFile,
  cp,
  readFile,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { recoverMessageAddress } from "viem";
const phrase = "test test test test test test test test test test test junk",
  password = "browser fixture password";
const output = resolve("artifacts/browser");
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), "ghost-extension-"));
let context;
let checks = 0;
const errors = [];
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html");
  res.end(
    "<!doctype html><html><head><title>Wallet fixture</title></head><body><h1>Wallet connection fixture</h1></body></html>",
  );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;
const extension = resolve("dist");
const start = () =>
  chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
function track(page) {
  page.on("pageerror", (e) => errors.push(e.message));
}
async function check(label, fn) {
  await fn();
  checks++;
  console.log("PASS", label);
}
try {
  context = await start();
  let sw =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const id = new URL(sw.url()).host;
  let wallet = await context.newPage();
  track(wallet);
  await wallet.goto("chrome-extension://" + id + "/wallet.html");
  await check("real MV3 extension loads", async () => {
    await wallet
      .getByRole("button", { name: "Create / import wallet" })
      .waitFor();
  });
  await check(
    "the visual guide works before setup without creating keys",
    async () => {
      await wallet
        .getByRole("button", { name: "See the stealth process" })
        .click();
      await wallet
        .getByRole("group", { name: "Stealth payment map" })
        .waitFor();
      assert.equal(await wallet.getByRole("tab").count(), 6);
      const proposal = wallet.getByRole("link", {
        name: "Read the original proposal ↗",
      });
      assert.equal(
        await proposal.getAttribute("href"),
        "https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803",
      );
      assert.equal(await proposal.getAttribute("rel"), "noopener noreferrer");
      await wallet
        .getByText("Spending reveals the claim key", { exact: false })
        .waitFor();
      await wallet
        .getByText(
          "Practice funding from your own account creates a public on-chain link.",
          { exact: false },
        )
        .waitFor();
      const s = await wallet.evaluate(() =>
        chrome.runtime.sendMessage({ target: "ui", action: "status" }),
      );
      assert.equal(s.result.vaultExists, false);
      await wallet
        .getByRole("button", { name: "Create or import a wallet", exact: true })
        .click();
    },
  );
  await wallet.getByLabel("Wallet password", { exact: true }).fill(password);
  await wallet.getByLabel("Confirm password").fill(password);
  await wallet.getByLabel("Recovery phrase (only when importing)").fill(phrase);
  await wallet.getByRole("checkbox").first().check();
  await wallet.getByRole("button", { name: "Create / import wallet" }).click();
  await check("WASM signer creates encrypted wallet", async () => {
    await wallet
      .getByRole("button", { name: "Show recovery phrase" })
      .waitFor({ timeout: 10000 });
    const s = await wallet.evaluate(() =>
      chrome.runtime.sendMessage({ target: "ui", action: "status" }),
    );
    assert.equal(s.ok, true);
    assert.equal(
      s.result.wallet.address,
      "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    );
  });
  await check("only encrypted secrets persist", async () => {
    const data = await wallet.evaluate(() => chrome.storage.local.get(null));
    assert.ok(data.vault.ciphertext);
    assert.ok(!JSON.stringify(data).includes(phrase));
    assert.ok(!JSON.stringify(data).includes(password));
  });
  await check(
    "encrypted backup downloads from the actual wallet screen",
    async () => {
      const next = wallet.waitForEvent("download");
      await wallet
        .getByRole("button", { name: "Download encrypted backup" })
        .click();
      const download = await next,
        data = JSON.parse(await readFile(await download.path(), "utf8"));
      assert.equal(data.cipher, "AES-256-GCM");
      assert.ok(!JSON.stringify(data).includes(phrase));
    },
  );
  await check("recovery phrase requires password confirmation", async () => {
    await wallet
      .getByLabel("Re-enter password to show recovery phrase")
      .fill("wrong password value");
    await wallet.getByRole("button", { name: "Show recovery phrase" }).click();
    await wallet
      .getByRole("alert")
      .filter({ hasText: "could not be unlocked" })
      .waitFor();
    assert.equal(await wallet.locator("#recovery-phrase").innerText(), "");
    await wallet
      .getByLabel("Re-enter password to show recovery phrase")
      .fill(password);
    await wallet.getByRole("button", { name: "Show recovery phrase" }).click();
    await wallet.getByText(phrase, { exact: true }).waitFor();
  });
  await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
  await check(
    "faucet screen prefills only the public funding address",
    async () => {
      await wallet
        .getByRole("button", { name: "Get test ETH", exact: true })
        .click();
      const link = wallet.getByRole("link", { name: "Open Hegota faucet" });
      const url = new URL(await link.getAttribute("href"));
      assert.equal(url.origin, "https://faucet.hegota-devnet-0.ethpandaops.io");
      assert.deepEqual(
        [...url.searchParams],
        [["address", "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"]],
      );
      await wallet
        .getByText("Opening the page does not mean ETH has been claimed.", {
          exact: false,
        })
        .waitFor();
    },
  );
  await check(
    "faucet opens in a separate tab without wallet signing",
    async () => {
      await context.route(
        "https://faucet.hegota-devnet-0.ethpandaops.io/**",
        (r) =>
          r.fulfill({
            contentType: "text/html",
            body: "<!doctype html><title>Faucet navigation fixture</title><h1>Faucet fixture</h1>",
          }),
      );
      const next = context.waitForEvent("page");
      await wallet.getByRole("link", { name: "Open Hegota faucet" }).click();
      const faucet = await next;
      await faucet.waitForLoadState();
      assert.equal(await faucet.title(), "Faucet navigation fixture");
      await faucet.close();
      await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
    },
  );
  await wallet.getByRole("button", { name: "New receiving address" }).click();
  await check("receiving envelope persists", async () => {
    await wallet
      .getByRole("button", { name: "Save envelope" })
      .first()
      .waitFor();
  });
  await check(
    "walkthrough navigation never claims an unsubmitted payment succeeded",
    async () => {
      await wallet.getByRole("button", { name: "Learn", exact: true }).click();
      await wallet.getByRole("tab", { name: "6. Verify", exact: true }).click();
      await wallet
        .getByText("No stealth receipt yet", { exact: true })
        .waitFor();
      await wallet
        .getByRole("tab", { name: "6. Verify", exact: true })
        .press("Home");
      assert.equal(
        await wallet
          .getByRole("tab", { name: "1. Faucet", exact: true })
          .getAttribute("aria-selected"),
        "true",
      );
      await wallet
        .getByRole("tab", { name: "1. Faucet", exact: true })
        .press("ArrowRight");
      await wallet
        .getByText("Receiving envelope saved", { exact: true })
        .waitFor();
    },
  );
  await check(
    "guide creates an encrypted receiving envelope and follows the selected account",
    async () => {
      await wallet
        .getByRole("button", { name: "Create fresh receiving address" })
        .click();
      const s = await wallet.evaluate(() =>
        chrome.runtime.sendMessage({ target: "ui", action: "status" }),
      );
      assert.equal(s.result.wallet.outputs.length, 2);
      const selected = wallet.getByLabel(
        "Receiving account for this walkthrough",
      );
      await wallet.waitForFunction(
        (address) =>
          document.querySelector("#journey-receiver")?.value === address,
        s.result.wallet.outputs[1].address,
      );
      await wallet
        .locator('#app[aria-busy="true"]')
        .waitFor({ state: "detached" });
      assert.equal(
        await selected.inputValue(),
        s.result.wallet.outputs[1].address,
      );
      await selected.selectOption(s.result.wallet.outputs[0].address);
      assert.equal(
        await wallet
          .getByLabel("Receiving account for this walkthrough")
          .inputValue(),
        s.result.wallet.outputs[0].address,
      );
      await wallet.getByRole("tab", { name: "5. Spend", exact: true }).click();
      await wallet
        .getByRole("heading", { name: "Illustrated frame sequence" })
        .waitFor();
      assert.equal(await wallet.locator(".frame-list li").count(), 4);
      await wallet.setViewportSize({ width: 380, height: 950 });
      assert.equal(
        await wallet.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      await wallet.screenshot({
        path: join(output, "journey-mobile.png"),
        fullPage: true,
      });
      await wallet.setViewportSize({ width: 1000, height: 1100 });
      await wallet.screenshot({
        path: join(output, "journey-desktop.png"),
        fullPage: true,
      });
      await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
    },
  );
  await check("popup closure preserves unlocked offscreen vault", async () => {
    await wallet.close();
    wallet = await context.newPage();
    track(wallet);
    await wallet.goto("chrome-extension://" + id + "/wallet.html");
    await wallet
      .getByRole("button", { name: "Save envelope" })
      .first()
      .waitFor();
  });
  const dapp = await context.newPage();
  track(dapp);
  await dapp.goto(origin);
  await check(
    "website sees provider but no account before connection",
    async () => {
      await dapp.waitForFunction(() => !!window.ghost);
      assert.deepEqual(
        await dapp.evaluate(() =>
          window.ghost.request({ method: "eth_accounts" }),
        ),
        [],
      );
    },
  );
  await check(
    "provider discovery coexists with website Ethereum providers",
    async () => {
      const details = await dapp.evaluate(
        () =>
          new Promise((resolve) => {
            window.addEventListener(
              "eip6963:announceProvider",
              (e) =>
                resolve({
                  name: e.detail.info.name,
                  rdns: e.detail.info.rdns,
                  frozen: Object.isFrozen(e.detail.provider),
                }),
              { once: true },
            );
            window.dispatchEvent(new Event("eip6963:requestProvider"));
          }),
      );
      assert.equal(details.name, "GHOST: Hegota Stealth Wallet");
      assert.ok(details.frozen);
    },
  );
  const approvalPage = context.waitForEvent("page");
  await dapp.evaluate(() => {
    window.connection = window.ghost.request({ method: "eth_requestAccounts" });
    window.connection.catch(() => {});
  });
  const approval = await approvalPage;
  track(approval);
  await check("connection shows actual origin in extension page", async () => {
    await approval.getByText(origin, { exact: true }).waitFor();
    await approval.getByRole("button", { name: "Connect website" }).click();
    assert.equal(
      (await dapp.evaluate(() => window.connection))[0],
      "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    );
  });
  await approval.close();
  await check("permissions do not transfer to a different origin", async () => {
    const other = await context.newPage();
    await other.goto(origin.replace("127.0.0.1", "localhost"));
    await other.waitForFunction(() => window.ghost);
    assert.deepEqual(
      await other.evaluate(() =>
        window.ghost.request({ method: "eth_accounts" }),
      ),
      [],
    );
    assert.equal(
      await other.evaluate(async () => {
        try {
          await window.ghost.request({
            method: "personal_sign",
            params: ["0x00", "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"],
          });
          return 0;
        } catch (e) {
          return e.code;
        }
      }),
      4100,
    );
    await other.close();
  });
  const signPage = context.waitForEvent("page");
  await dapp.evaluate(() => {
    window.signing = window.ghost.request({
      method: "personal_sign",
      params: ["0x68656c6c6f", "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"],
    });
    window.signing.catch(() => {});
  });
  const sign = await signPage;
  track(sign);
  await check(
    "website message is signed only after explicit approval",
    async () => {
      await sign.getByRole("button", { name: "Approve request" }).waitFor();
      await sign.getByRole("button", { name: "Approve request" }).click();
      const signature = await dapp.evaluate(() => window.signing);
      assert.equal(
        await recoverMessageAddress({
          message: { raw: "0x68656c6c6f" },
          signature,
        }),
        "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      );
    },
  );
  await sign.close();
  await check(
    "closing an approval tab rejects the website request",
    async () => {
      const next = context.waitForEvent("page");
      await dapp.evaluate(() => {
        window.closedRequest = window.ghost
          .request({
            method: "personal_sign",
            params: ["0x00", "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"],
          })
          .then(
            () => 0,
            (e) => e.code,
          );
      });
      const page = await next;
      await page.getByRole("button", { name: "Approve request" }).waitFor();
      await page.close();
      assert.equal(await dapp.evaluate(() => window.closedRequest), 4001);
    },
  );
  await check("raw signing methods and wrong chains are refused", async () => {
    for (const request of [
      { method: "eth_sign", params: [] },
      { method: "wallet_switchEthereumChain", params: [{ chainId: "0x1" }] },
    ]) {
      const result = await dapp.evaluate(async (r) => {
        try {
          await window.ghost.request(r);
          return 0;
        } catch (e) {
          return e.code;
        }
      }, request);
      assert.ok([4200, 4902].includes(result));
    }
  });
  await check("web page cannot invoke privileged vault actions", async () => {
    const result = await dapp.evaluate(
      () =>
        new Promise((resolve) => {
          const listener = (e) => {
            if (
              e.data?.source === "ghost-extension" &&
              e.data?.id === "forged"
            ) {
              window.removeEventListener("message", listener);
              resolve(e.data);
            }
          };
          window.addEventListener("message", listener);
          window.postMessage(
            {
              source: "ghost-page",
              type: "request",
              id: "forged",
              method: "reveal",
              params: [],
            },
            location.origin,
          );
        }),
    );
    assert.equal(result.error.code, 4200);
  });
  await wallet.reload();
  await wallet.getByRole("button", { name: "Disconnect", exact: true }).click();
  await check("revocation removes account access", async () => {
    assert.deepEqual(
      await dapp.evaluate(() =>
        window.ghost.request({ method: "eth_accounts" }),
      ),
      [],
    );
  });
  await check("passkey unlock: setup, lock, unlock and removal", async () => {
    // WebAuthn requires the focused page, as it is for a real user click.
    await wallet.bringToFront();
    const cdp = await context.newCDPSession(wallet);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send(
      "WebAuthn.addVirtualAuthenticator",
      {
        options: {
          protocol: "ctap2",
          ctap2Version: "ctap2_1",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          hasPrf: true,
          automaticPresenceSimulation: true,
        },
      },
    );
    await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
    const box = wallet.locator(".passkey-settings");
    await box.getByLabel("Wallet password").fill("wrong fixture password");
    await box.getByRole("button", { name: "Set up passkey unlock" }).click();
    await wallet.locator("#notice").waitFor();
    const none = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
    assert.equal(
      none.credentials.length,
      0,
      "wrong password creates no passkey",
    );
    // A wrong attempt arms the backoff; wait it out before the real setup.
    await wallet.waitForTimeout(1200);
    await box.getByLabel("Wallet password").fill(password);
    await box.getByRole("button", { name: "Set up passkey unlock" }).click();
    await wallet.getByText("Passkey unlock is on.").waitFor();
    const stored = await wallet.evaluate(() =>
      chrome.storage.local.get("passkey"),
    );
    assert.ok(stored.passkey?.ciphertext);
    assert.ok(!JSON.stringify(stored).includes(password));
    await wallet.getByRole("button", { name: "Lock", exact: true }).click();
    await wallet.getByRole("button", { name: "Unlock with passkey" }).click();
    await wallet.getByRole("button", { name: "Wallet", exact: true }).waitFor();
    await wallet.getByRole("button", { name: "Remove passkey unlock" }).click();
    await wallet.getByText("Passkey unlock removed.").waitFor();
    await wallet.getByRole("button", { name: "Lock", exact: true }).click();
    await wallet.getByRole("button", { name: "Unlock wallet" }).waitFor();
    assert.equal(
      await wallet.getByRole("button", { name: "Unlock with passkey" }).count(),
      0,
    );
    await wallet.getByLabel("Password").fill(password);
    await wallet.getByRole("button", { name: "Unlock wallet" }).click();
    await wallet.getByRole("button", { name: "Wallet", exact: true }).waitFor();
    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
    const noPrf = await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        hasPrf: false,
        automaticPresenceSimulation: true,
      },
    });
    await box.getByLabel("Wallet password").fill(password);
    await box.getByRole("button", { name: "Set up passkey unlock" }).click();
    await wallet.getByText(/does not support PRF/).waitFor();
    assert.equal(
      (await wallet.evaluate(() => chrome.storage.local.get("passkey")))
        .passkey,
      undefined,
    );
    await cdp.send("WebAuthn.removeVirtualAuthenticator", {
      authenticatorId: noPrf.authenticatorId,
    });
  });
  await check(
    "navigation marks the open section and copy confirms",
    async () => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await wallet
        .getByRole("button", { name: "History", exact: true })
        .click();
      await wallet.getByText("No activity yet").waitFor();
      assert.equal(
        await wallet
          .getByRole("button", { name: "History", exact: true })
          .getAttribute("aria-current"),
        "page",
      );
      assert.equal(
        await wallet
          .getByRole("button", { name: "Check transaction inclusion" })
          .count(),
        0,
      );
      await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
      const copyFunding = wallet.getByRole("button", { name: "Copy" }).first();
      await copyFunding.click();
      await wallet.getByText("Copied ✓").first().waitFor();
      assert.match(
        await wallet.evaluate(() => navigator.clipboard.readText()),
        /^0x[0-9a-fA-F]{40}$/,
      );
    },
  );
  await check("hide balances masks amounts and survives a reload", async () => {
    await wallet.getByRole("button", { name: "Wallet", exact: true }).click();
    await wallet.getByRole("button", { name: "Hide balances" }).click();
    await wallet.getByText("•••••• ETH").first().waitFor();
    assert.equal(
      await wallet.locator("[data-balance]", { hasText: /\d ETH/ }).count(),
      0,
    );
    await wallet.reload();
    await wallet.getByRole("button", { name: "Show balances" }).waitFor();
    await wallet.getByRole("button", { name: "Show balances" }).click();
    await wallet.getByRole("button", { name: "Hide balances" }).waitFor();
  });
  await wallet.setViewportSize({ width: 380, height: 900 });
  await check("narrow layout has no horizontal overflow", async () =>
    assert.equal(
      await wallet.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    ),
  );
  await wallet.screenshot({ path: join(output, "wallet.png"), fullPage: true });
  await context.close();
  context = await start();
  sw =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  wallet = await context.newPage();
  track(wallet);
  await wallet.goto(
    "chrome-extension://" + new URL(sw.url()).host + "/wallet.html",
  );
  await check("browser restart locks the wallet", async () => {
    await wallet.getByRole("button", { name: "Unlock wallet" }).waitFor();
  });
  await wallet.getByLabel("Password", { exact: true }).fill(password);
  await wallet.getByRole("button", { name: "Unlock wallet" }).click();
  await check(
    "password restores persisted receiving envelope after restart",
    async () => {
      await wallet
        .getByRole("button", { name: "Save envelope" })
        .first()
        .waitFor({ timeout: 10000 });
    },
  );
  assert.deepEqual(errors, []);
  await writeFile(
    join(output, "results.json"),
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log(checks + " browser checks passed");
} catch (e) {
  for (const page of context?.pages() ?? []) {
    console.error(
      "FAILED PAGE",
      page.url(),
      (await page.locator("body").innerText()).slice(0, 1800),
    );
  }
  console.error("PAGE ERRORS", errors);
  throw e;
} finally {
  await context?.close();
  await new Promise((r) => server.close(r));
  await rm(profile, { recursive: true, force: true });
}
