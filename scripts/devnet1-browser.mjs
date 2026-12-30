import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright";
import { sphincs160 } from "@hypertree/core";
import { hexToBytes, keccak256, toHex, padHex } from "viem";
import {
  signatureHash,
  transactionHash,
  encodeFrameTransaction,
} from "../src/devnet1/frames.mjs";
import { CHAIN_HEX, GENESIS } from "../src/devnet1/profile.mjs";
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false },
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route("**/*", (r) =>
    new URL(r.request().url()).origin === new URL(base).origin
      ? r.continue()
      : r.abort(),
  );
  await page.goto(base + "devnet1.html");
  const workerResult = await page.evaluate(async () => {
    const { seal, unseal } = await import("/src/vault.mjs");
    const w = new Worker(new URL("/src/devnet1/worker.mjs", location.origin), {
      type: "module",
    });
    let id = 0,
      checks = 0;
    const pending = new Map();
    w.onmessage = ({ data }) => {
      const p = pending.get(data.id);
      pending.delete(data.id);
      data.error ? p.reject(Error(data.error)) : p.resolve(data.result);
    };
    const call = (action, args = {}) =>
      new Promise((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        w.postMessage({ id, action, args });
      });
    const check = (ok, message) => {
      if (!ok) throw Error(message);
      checks++;
    };
    const password = "public browser regression password";
    try {
      const before = await call("create"),
        output = await call("generate");
      check(before.publicKeyBytes === 40, "new signer public key width");
      check(
        (await call("scan", { envelope: output.envelope })).address ===
          output.address,
        "browser ML-KEM-1024 discovery",
      );
      const signed = await call("prepare", {
        envelope: output.envelope,
        options: { destination: "0x" + "11".repeat(20), amount: 100n },
      });
      check(
        signed.signatureBytes === 6772 && signed.localVerified,
        "browser new signer and local verifier",
      );
      const backup = await call("backup", { password });
      const payload = await unseal(backup, password);
      check(
        payload.profile === "ghost-hegota-devnet-1-v1" &&
          payload.chainId === 702633016 &&
          payload.signatures === 1,
        "backup pins profile, network and request count",
      );
      const raw = await call("signed", { hash: signed.hash });
      check(raw.raw.startsWith("0x06"), "serialized new envelope");
      let replay = false;
      try {
        await call("signed", { hash: signed.hash });
      } catch {
        replay = true;
      }
      check(replay, "single use prepared transaction");
      await call("clear");
      const restored = await call("restore", { envelope: backup, password });
      check(
        restored.identity.fingerprint === before.fingerprint &&
          restored.outputs[0].address === output.address,
        "restore retains keys and address",
      );
      const foreign = await seal(
        { ...payload, profile: "ghost-devnet-0-v3" },
        password,
      );
      let refused = false;
      try {
        await call("restore", { envelope: foreign, password });
      } catch {
        refused = true;
      }
      check(refused, "cross-profile restore refused");
      check(
        (await unseal(await call("backup", { password }), password)).seed ===
          payload.seed,
        "failed restore preserves open identity",
      );
      // Generating for a different recipient must not put their output in this
      // owner's backup and make its next recovery impossible.
      const other = await call("create");
      await call("restore", { envelope: backup, password });
      await call("generate", { meta: other.meta });
      const again = await call("restore", {
        envelope: await call("backup", { password }),
        password,
      });
      check(
        again.outputs.length === 1 &&
          again.outputs[0].address === output.address,
        "foreign recipient does not poison recovery bundle",
      );
      return { checks, submitted: false };
    } finally {
      w.terminate();
    }
  });
  assert.equal(workerResult.checks, 10);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
    "mobile layout fits",
  );
  await page.locator("#create").click();
  await page.waitForFunction(
    () => document.querySelector("#meta").value.length === 3358,
  );
  await page.locator("#generate").click();
  await page.waitForFunction(
    () => document.querySelector("#outputs").options.length === 1,
  );
  assert.equal(
    await page.locator("#prepare").isDisabled(),
    true,
    "funded actions need backup",
  );
  await page.locator("#password").fill("public UI regression password");
  const saved = page.waitForEvent("download");
  await page.locator("#backup").click();
  assert.match((await saved).suggestedFilename(), /devnet-1/);
  await page.waitForFunction(() =>
    document
      .querySelector("#backup-state")
      .textContent.startsWith("Encrypted backup exported"),
  );
  assert.equal(await page.locator("#prepare").isEnabled(), true);
  assert.equal(await page.locator("#send").isDisabled(), true);
  let sendCount = 0,
    lastCall = null,
    runtime = null,
    hash = null;
  const normalize = (c) => ({
    chainId: Number(BigInt(c.chainId)),
    nonce: BigInt(c.nonce),
    sender: c.from,
    frames: c.frames.map((f) => ({
      ...f,
      mode: Number(BigInt(f.mode)),
      flags: Number(BigInt(f.flags)),
      gasLimit: BigInt(f.executionGas),
      stateGasLimit: BigInt(f.stateGas),
      value: BigInt(f.value),
    })),
    maxFee: BigInt(c.maxFee),
    maxPriorityFeePerGas: BigInt(c.maxPriorityFeePerGas),
  });
  await page.route(
    (url) => url.pathname === "/rpc",
    async (route) => {
      const q = route.request().postDataJSON();
      let result, error;
      if (q.method === "eth_chainId") result = CHAIN_HEX;
      else if (q.method === "eth_getBlockByNumber") result = { hash: GENESIS };
      else if (q.method === "eth_getBalance") result = "0x2386f26fc10000";
      else if (q.method === "eth_getCode")
        result =
          q.params[0].toLowerCase() ===
          "0x4e59b44847b379578588920ca78fbf26c0b4956c"
            ? "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3"
            : q.params[1] === "0x1"
              ? runtime
              : "0x";
      else if (q.method === "eth_getTransactionCount") result = "0x0";
      else if (q.method === "eth_call") {
        const tx = normalize(q.params[0]),
          proof = hexToBytes(tx.frames[0].data);
        if (
          !(await sphincs160.verify(
            proof.slice(2, 42),
            hexToBytes(signatureHash(tx)),
            proof.slice(82),
          ))
        )
          error = { code: -32003, message: "EIP-8141 proof frame failed" };
        else {
          lastCall = tx;
          result = "0x";
        }
      } else if (q.method === "eth_estimateGas") result = "0x90000";
      else if (q.method === "eth_sendRawTransaction") {
        sendCount++;
        assert.equal(q.params[0], encodeFrameTransaction(lastCall));
        hash = transactionHash(lastCall);
        runtime = "0x" + lastCall.frames[1].data.slice(96);
        result = hash;
      } else if (q.method === "eth_getTransactionReceipt") {
        const send = lastCall.frames.at(-1),
          to = "0x" + send.data.slice(2, 42);
        result = {
          transactionHash: hash,
          blockNumber: "0x1",
          gasUsed: "0x90000",
          frameReceipts: lastCall.frames.map((f, i) => ({
            status: "0x1",
            logs:
              i === lastCall.frames.length - 1
                ? [
                    {
                      address: "0x" + "ff".repeat(19) + "fe",
                      topics: [
                        keccak256(toHex("Transfer(address,address,uint256)")),
                        padHex(lastCall.sender, { size: 32 }),
                        padHex(to, { size: 32 }),
                      ],
                      data: "0x" + send.data.slice(42),
                    },
                  ]
                : [],
          })),
        };
      } else throw Error("Unexpected test RPC method: " + q.method);
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: q.id,
          ...(error ? { error } : { result }),
        }),
      });
    },
  );
  await page.locator("#destination").fill("0x" + "11".repeat(20));
  await page.locator("#prepare").click();
  await page.waitForFunction(() =>
    document.querySelector("#review").textContent.includes("Review expires"),
  );
  assert.equal(
    await page.locator("#send").isDisabled(),
    true,
    "signing requires an updated backup",
  );
  await page.locator("#password").fill("public UI regression password");
  const updated = page.waitForEvent("download");
  await page.locator("#backup").click();
  await updated;
  await page.locator("#consent").check();
  await page.waitForFunction(() => !document.querySelector("#send").disabled);
  await page.locator("#send").click();
  await page.waitForFunction(() =>
    document.querySelector("#status").textContent.startsWith("Submitted once"),
  );
  assert.equal(sendCount, 1);
  assert.equal(await page.locator("#send").isDisabled(), true);
  await page.locator("#inspect").click();
  await page.waitForFunction(() =>
    document
      .querySelector("#result")
      .textContent.startsWith("Payment verified"),
  );
  await page.reload();
  await page.locator("#inspect").click();
  await page.waitForFunction(() =>
    document
      .querySelector("#result")
      .textContent.startsWith("Payment verified"),
  );
  assert.equal(sendCount, 1, "receipt reconciliation never resubmits");
  await page.setViewportSize({ width: 1440, height: 900 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
    "desktop layout fits",
  );
  console.log(
    JSON.stringify({
      worker: workerResult,
      uiChecks: 14,
      publicRpcRequestsAllowed: false,
      simulatedRpcSubmissionCount: sendCount,
    }),
  );
} finally {
  await browser?.close();
  await server.close();
}
