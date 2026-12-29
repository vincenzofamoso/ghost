// Times a full announcement scan from genesis on the configured devnet.
// Uses the public fixture phrase; never use it for funds.
import { VaultEngine } from "../src/vault-engine.mjs";
const e = new VaultEngine({ persist: async () => {} });
await e.create(
  "fixture password only",
  "test test test test test test test test test test test junk",
);
const t0 = performance.now();
let r,
  calls = 0;
do {
  r = await e.scan();
  calls++;
} while (!r.done);
const s = (performance.now() - t0) / 1000;
console.log(
  JSON.stringify({ seconds: +s.toFixed(1), blocks: Number(r.to) + 1, calls }),
);
e.lock();
