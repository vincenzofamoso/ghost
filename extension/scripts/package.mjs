import { writeFile, mkdir, readFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { RPC_URL as rpc, CHAIN_ID } from "../src/config.mjs";
import { RPC as devnet1Rpc } from "../src/core/devnet1/profile.mjs";
import {
  RAILGUN_DEPLOYMENTS,
  requireRailgunProfile,
} from "../src/railgun-policy.mjs";
const railgunOrigins = new Set();
for (const p of RAILGUN_DEPLOYMENTS.filter((p) => p.enabled)) {
  requireRailgunProfile(p.chainId);
  if (p.chainId !== CHAIN_ID)
    throw Error("RAILGUN activation must match the wallet network");
  for (const endpoint of [
    ...p.rpcUrls,
    ...p.poiNodes,
    ...p.artifactOrigins,
    ...(p.sdkDataOrigins ?? []),
  ])
    railgunOrigins.add(new URL(endpoint).origin);
  for (const peer of p.wakuPeers) {
    const match = /^\/dns[46]\/([a-z0-9.-]+)\/tcp\/(\d+)\/wss(?:\/|$)/i.exec(
      peer,
    );
    if (!match) throw Error("RAILGUN requires explicitly pinned WSS peers");
    railgunOrigins.add(
      "wss://" + match[1] + (match[2] === "443" ? "" : ":" + match[2]),
    );
  }
}
const httpsOrigins = [...railgunOrigins].filter((u) => u.startsWith("https:"));
const { version } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
);
const archiveName = `ghost-wallet-extension-${version}.zip`;
const manifest = {
  manifest_version: 3,
  name: "GHOST: Hegota Stealth Wallet",
  short_name: "GHOST",
  version,
  description:
    "A local encrypted wallet for Hegota funding, stealth receiving and transaction approvals.",
  minimum_chrome_version: "120",
  icons: { 128: "icon128.png" },
  permissions: ["storage", "offscreen", "idle"],
  host_permissions: [
    ...new Set([
      rpc + "/*",
      devnet1Rpc + "/*",
      ...httpsOrigins.map((u) => u + "/*"),
    ]),
  ],
  background: { service_worker: "background.js", type: "module" },
  action: {
    default_popup: "wallet.html",
    default_title: "GHOST Wallet",
    default_icon: { 128: "icon128.png" },
  },
  content_scripts: [
    {
      matches: ["https://*/*", "http://*/*"],
      js: ["content.js"],
      run_at: "document_start",
      all_frames: false,
    },
    {
      matches: ["https://*/*", "http://*/*"],
      js: ["inpage.js"],
      world: "MAIN",
      run_at: "document_start",
      all_frames: false,
    },
  ],
  content_security_policy: {
    extension_pages: `script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; connect-src 'self' ${rpc} ${devnet1Rpc} ${[...railgunOrigins].join(" ")}; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:;`,
  },
};
await writeFile("dist/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
let revision;
try {
  revision = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
} catch {
  // Source archives have no .git directory; preserve their recorded revision.
  revision = JSON.parse(
    await readFile("../SOURCE-MANIFEST.json", "utf8"),
  ).revision;
}
if (!/^[0-9a-f]{40}$/.test(revision))
  throw Error("A valid source revision is required for release provenance");
for (const name of ["LICENSE", "NOTICE"])
  await writeFile("dist/" + name, await readFile(name));
await writeFile(
  "dist/SOURCE.txt",
  `GHOST extension ${version}\nLicense: GPL-3.0-only\nSource revision: ${revision}\n\nSource and build instructions:\nhttps://github.com/vincenzofamoso/ghost/tree/${revision}/extension\n\nThe same release includes ghost-wallet-extension-${version}-source.tar.gz.\nThis contains extension sources, build scripts, the dependency lockfile and\ninstalled production dependency packages with their source and notices.\nSee README.md to rebuild; third-party licenses remain in effect.\nCircuit proving artifacts are not redistributed.\n`,
);
const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
const notices = [];
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (!path || pkg.dev) continue;
  notices.push(
    `\n## ${pkg.name || path.replace("node_modules/", "")} ${pkg.version}\nLicense metadata: ${pkg.license || "See included license"}\n`,
  );
  for (const name of (await readdir(path)).filter((n) =>
    /^(?:licen[cs]e|copying|notice|copyright)(?:[-.].*)?$/i.test(n),
  )) {
    try {
      notices.push(name + "\n" + (await readFile(path + "/" + name, "utf8")));
    } catch {}
  }
}
await writeFile("dist/THIRD_PARTY_LICENSES.txt", notices.join("\n"));
// Keep the archive in one root folder so it is ready for Load unpacked.
await mkdir("artifacts", { recursive: true });
execFileSync("python3", [
  "-c",
  `import zipfile,pathlib,sys
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
 for p in sorted(pathlib.Path('dist').rglob('*')):
  if p.is_file():
   info=zipfile.ZipInfo(str(pathlib.Path('ghost-wallet-extension')/p.relative_to('dist')),date_time=(1980,1,1,0,0,0))
   info.compress_type=zipfile.ZIP_DEFLATED
   info.external_attr=0o100644 << 16
   z.writestr(info,p.read_bytes(),compresslevel=9)`,
  "artifacts/" + archiveName,
]);
const data = await readFile("artifacts/" + archiveName);
await writeFile(
  "artifacts/SHA256SUMS",
  createHash("sha256").update(data).digest("hex") + "  " + archiveName + "\n",
);
console.log("Packaged GHOST extension:", data.length, "bytes");
