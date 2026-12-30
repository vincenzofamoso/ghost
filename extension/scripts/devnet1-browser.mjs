import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
const profile = await mkdtemp(join(tmpdir(), "ghost-devnet1-extension-")),
  extension = resolve("dist");
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });
  await context.route(/^https?:/, (r) => r.abort());
  const sw =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent("serviceworker"));
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto(
    "chrome-extension://" + new URL(sw.url()).host + "/devnet1.html",
  );
  await page.locator("#create").click();
  await page.waitForFunction(
    () => document.querySelector("#meta").value.length === 3358,
  );
  const meta = await page.locator("#meta").inputValue();
  await page.locator("#generate").click();
  await page.waitForFunction(
    () => document.querySelector("#outputs").options.length === 1,
  );
  const address = await page.locator("#outputs").inputValue();
  await page.locator("#password").fill("public packaged extension password");
  const event = page.waitForEvent("download");
  await page.locator("#backup").click();
  const download = await event,
    path = await download.path();
  await page.waitForFunction(() => !document.querySelector("#clear").disabled);
  await page.locator("#clear").click();
  await page.waitForFunction(() => !document.querySelector("#meta").value);
  await page.locator("#password").fill("public packaged extension password");
  await page.locator("#restore").setInputFiles(path);
  await page.waitForFunction(() =>
    document
      .querySelector("#status")
      .textContent.startsWith("Devnet-1 identity and original"),
  );
  assert.equal(await page.locator("#meta").inputValue(), meta);
  assert.equal(await page.locator("#outputs").inputValue(), address);
  assert.deepEqual(
    await page.evaluate(() => chrome.storage.local.get(null)),
    {},
    "pilot does not replace or create a legacy vault",
  );
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      checks: 5,
      packagedMV3: true,
      networkRequestsAllowed: false,
      submitted: false,
    }),
  );
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
