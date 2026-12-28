import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
const base = process.env.BASE_URL || "http://127.0.0.1:19041/";
const dir =
  process.env.SITE_ARTIFACT_DIR ||
  (process.env.ARTIFACT_DIR
    ? process.env.ARTIFACT_DIR + "/site"
    : "/home/ops/output/ghost/website-browser");
await mkdir(dir, { recursive: true });
const evidence = JSON.parse(
  await readFile(
    new URL("../public/data/ghost-roundtrip.json", import.meta.url),
  ),
);
let checks = 0;
const check = (value, label) => {
  assert.ok(value, label);
  checks++;
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox"],
});
const errors = [],
  failures = [],
  chainCalls = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await context.addInitScript(() => {
    window.ethereum = {
      request() {
        throw Error("Presentation pages must not request a wallet");
      },
    };
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) failures.push(r.url() + " " + r.status());
  });
  page.on("request", (r) => {
    if (r.url().endsWith("/rpc") || r.url().includes("rpc.hegota"))
      chainCalls.push(r.url());
  });
  await page.goto(base, { waitUntil: "networkidle" });
  check(
    (await page.title()) === "GHOST: Hegota Stealth Wallet",
    "overview is the public entry point",
  );
  check(
    (await page.locator("h1").innerText()).includes("Post-quantum"),
    "first screen explains the product",
  );
  check(
    (await page.locator("#evidence").innerText()).includes(
      evidence.spend.gasUsed.toLocaleString("en-US"),
    ),
    "gas figure matches the committed experiment",
  );
  check(
    (await page.locator("#evidence code").innerText()) === evidence.spend.hash,
    "transaction hash matches the evidence",
  );
  check(
    (await page
      .getByRole("link", { name: "Read the original proposal ↗", exact: true })
      .getAttribute("href")) ===
      "https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803",
    "the hero attributes the original bootstrap proposal",
  );
  await page.getByRole("tab", { name: "First spend", exact: true }).click();
  check(
    await page.locator("#panel-arrival").isHidden(),
    "flow switches away from the prior stage",
  );
  check(
    await page.locator("#panel-spend").isVisible(),
    "four-frame explanation is interactive",
  );
  await page
    .getByRole("tab", { name: "First spend", exact: true })
    .press("ArrowRight");
  check(
    await page.locator("#panel-after").isVisible(),
    "flow supports keyboard navigation",
  );
  check(
    (await page.locator("#stage-after").getAttribute("aria-selected")) ===
      "true",
    "selected flow has accessible state",
  );
  await page
    .getByRole("tab", { name: "After spending", exact: true })
    .press("Home");
  check(
    await page.locator("#panel-arrival").isVisible(),
    "Home returns to the first flow stage",
  );
  await page.locator(".faq-list summary").first().click();
  check(
    (await page.locator(".faq-list details").first().getAttribute("open")) !==
      null,
    "FAQ expands without a custom widget",
  );
  const report = await (
    await page.request.get(new URL("data/ghost-roundtrip.json", base).href)
  ).json();
  check(
    report.spend.hash === evidence.spend.hash &&
      report.checks.senderBalanceAndFee,
    "experiment JSON is served and matches the actual report",
  );
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({
    path: dir + "/overview-desktop.png",
    fullPage: true,
  });
  await page.screenshot({ path: dir + "/overview-hero.png" });
  await page.goto(new URL("docs.html", base).href, {
    waitUntil: "networkidle",
  });
  check(
    (await page
      .locator("#overview")
      .getByRole("link", {
        name: "original PQ Stealth Account Bootstrap proposal",
        exact: true,
      })
      .getAttribute("href")) ===
      "https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803",
    "the guide records the original proposal as the product target",
  );
  check(
    (await page.locator(".doc-section").count()) === 12,
    "guide covers the complete technical lifecycle",
  );
  await page.keyboard.press("/");
  check(
    await page
      .locator("#docs-search")
      .evaluate((e) => e === document.activeElement),
    "slash focuses documentation search",
  );
  await page.locator("#docs-search").fill("PBKDF2");
  check(
    (await page.locator(".doc-section:visible").count()) === 1 &&
      (await page.locator("#keys").isVisible()),
    "search finds key-management details",
  );
  await page.locator("#docs-search").fill("hegota");
  check(
    await page.locator("#start").isVisible(),
    "search matches accented network names",
  );
  await page.locator("#docs-search").fill("there-is-no-such-primitive");
  check(
    await page.locator("#no-results").isVisible(),
    "empty search has an explicit state",
  );
  await page.locator("#docs-search").press("Escape");
  check(
    (await page.locator(".doc-section:visible").count()) === 12,
    "Escape clears the search",
  );
  await page.locator("#docs-search").fill("PBKDF2");
  await page.evaluate(() => {
    location.hash = "frames";
  });
  await page.waitForFunction(() => !document.querySelector("#frames").hidden);
  check(
    (await page.locator("#docs-search").inputValue()) === "",
    "deep links reveal a section hidden by search",
  );
  await page.locator("#docs-search").fill("PBKDF2");
  await page.evaluate(() => {
    location.hash = "railgun-funding";
  });
  await page.waitForFunction(() => !document.querySelector("#developers").hidden);
  check(
    await page.locator("#railgun-funding").isVisible(),
    "subsection deep links reveal their filtered parent section",
  );
  check(
    (await page.locator("#docs-search").inputValue()) === "",
    "subsection deep links clear the active documentation filter",
  );
  await page.locator("[data-copy]").click();
  check(
    (await page.evaluate(() => navigator.clipboard.readText())) ===
      evidence.spend.hash,
    "transaction hash copies exactly",
  );
  for (const path of ["", "docs.html"]) {
    await page.goto(new URL(path, base).href, { waitUntil: "networkidle" });
    const broken = await page
      .locator('a[href^="#"]')
      .evaluateAll((links) =>
        links
          .filter(
            (a) =>
              !document.getElementById(decodeURIComponent(a.hash.slice(1))),
          )
          .map((a) => a.hash),
      );
    check(
      broken.length === 0,
      "all fragment links resolve on " + (path || "overview"),
    );
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 950 });
      check(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "no horizontal overflow at " + width + " " + (path || "overview"),
      );
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: "instant" }),
      );
      if (width === 390)
        await page.screenshot({
          path: dir + "/" + (path ? "guide" : "overview") + "-mobile.png",
          fullPage: true,
        });
    }
  }
  await page.setViewportSize({ width: 390, height: 950 });
  await page.locator("#menu-toggle").click();
  check(await page.locator("#site-nav").isVisible(), "mobile menu opens");
  await page.locator("#site-nav a").filter({ hasText: "Evidence" }).click();
  await page.waitForURL(new URL("#evidence", base).href);
  check(
    await page.locator("#site-nav").isHidden(),
    "mobile navigation closes after selecting a destination",
  );
  check(
    chainCalls.length === 0,
    "overview and guide make no RPC or wallet requests",
  );
  check(errors.length === 0, "no browser errors: " + errors.join("; "));
  check(failures.length === 0, "no failed assets: " + failures.join("; "));
  await context.close();
  const noJs = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 950 },
  });
  const plain = await noJs.newPage();
  await plain.goto(base);
  check(
    (await plain.locator(".lifecycle-panel:visible").count()) === 3,
    "all flow content is available without JavaScript",
  );
  check(
    await plain.locator("#site-nav").isVisible(),
    "navigation remains available without JavaScript",
  );
  check(
    await plain
      .locator("body")
      .evaluate((e) => getComputedStyle(e).fontFamily.includes("Host")),
    "styles load without JavaScript",
  );
  await plain.goto(new URL("docs.html", base).href);
  check(
    (await plain.locator(".doc-section:visible").count()) === 12,
    "all documentation remains readable without JavaScript",
  );
  await noJs.close();
  const summary = {
    checks,
    base,
    errors,
    failures,
    chainCalls,
    scope:
      "Presentation, navigation, responsiveness and technical evidence. No wallet access or on-chain writes.",
  };
  await writeFile(dir + "/results.json", JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
} finally {
  await browser.close();
}
