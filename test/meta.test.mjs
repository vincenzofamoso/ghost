import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (f) => readFileSync(new URL(f, root), "utf8");
const meta = (html, attr, key) =>
  html.match(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`))?.[1];
const png = (f) => {
  const b = readFileSync(new URL(f, root));
  assert.equal(b.toString("latin1", 1, 4), "PNG", `${f} is a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

const pages = {
  "index.html": "https://ghostwallet.my/",
  "docs.html": "https://ghostwallet.my/docs.html",
  "lab.html": "https://ghostwallet.my/lab.html",
};

for (const [page, url] of Object.entries(pages)) {
  test(`${page} publishes a complete link preview`, () => {
    const html = read(page);
    for (const key of ["og:title", "og:description", "og:image", "og:url"])
      assert.ok(meta(html, "property", key), `${page} has ${key}`);
    assert.equal(meta(html, "name", "twitter:card"), "summary_large_image");
    assert.equal(meta(html, "property", "og:url"), url);
    assert.match(html, new RegExp(`<link rel="canonical" href="${url}"`));
    assert.equal(meta(html, "property", "og:image"), "https://ghostwallet.my/og.png");
    assert.match(html, /rel="apple-touch-icon" href="\.\/apple-touch-icon\.png"/);
  });
}

test("preview and icon assets ship with the expected dimensions", () => {
  assert.deepEqual(png("public/og.png"), [1200, 630]);
  assert.deepEqual(png("public/apple-touch-icon.png"), [180, 180]);
  assert.deepEqual(png("public/favicon-32.png"), [32, 32]);
});

test("sitemap lists every public page", () => {
  assert.ok(existsSync(new URL("public/sitemap.xml", root)));
  const xml = read("public/sitemap.xml");
  for (const url of Object.values(pages)) assert.ok(xml.includes(`<loc>${url}</loc>`), url);
});
