# GHOST · Stealth Address Framework

A browser-first research application for hybrid post-quantum stealth-address generation, receiving test ETH and attempting an experimental PQ first spend on Hegotá devnet-0. **Not a production privacy wallet. Spending reveals the claim key and links the output to the recipient's public meta-address.**

Public repository: `vincenzofamoso/ghost`. No shared signer, production wallet keys, mainnet operation or autonomous agent service.

## Run

Node.js 22.13+ and Anvil v1.8.1 are required for the full test suite. Browser checks use system Chrome (`CHROME_BIN` can override it).

```sh
npm ci --ignore-scripts
npm test
npm run dev
npm run test:browser
npm run build
```

The development server binds `127.0.0.1:19041`; the production preview command uses port 19042. All test chains use isolated random loopback ports. `npm run probe` performs read-only devnet checks and a state-overridden simulation attempt; it never broadcasts.

## Included

- Real ML-KEM-768 + secp256k1 discovery and a 1,303-byte draft meta-address.
- Counterfactual CREATE2 addresses using an original GHOST account prefix, full-address recipient scanning and source-pinned factory code.
- PQ-only and AND hybrid frame plans with real leanSPHINCS signing/verification in a browser worker.
- Installed-wallet test funding, optional experimental ERC-5564 announcements, bounded discovery scans and explicit balance checks.
- Encrypted research backups; no browser storage, telemetry or server key custody.
- A same-origin, method-limited devnet relay with no keys, needed because the public RPC omits browser CORS headers.
- One-shot type-6 spend attempts, explicit research consent, local hash calculation and frame-level receipt interpretation.
- Scope-aware evidence, primary source links and recorded capability failures.

## What has not been established

The upstream draft has no assigned scheme ID or fixed reference account prefix. GHOST's scheme ID, key derivation label, account bytes and single-native-call format are experimental choices documented in [architecture](docs/architecture.md). Sponsored/token-only spending is not implemented.

The author's published proof verifies locally and its transaction hash is reproduced exactly. Anvil tests establish funding and CREATE2 deployment/runtime behavior; it does not support the draft frame opcodes. Browser wallet/RPC outcome tests are simulated. **No GHOST public-chain deployment or successful full-layout spend is claimed.** The public RPC returned HTTP 406 for the read-only frame simulation attempts, recorded in `public/data/devnet-probe.json`.

A Reth backend now passes read-only `eth_call`/`eth_estimateGas` preflight for both full layouts using virtual sender balances, with negative controls rejecting corrupt proofs, changed nonces and unfunded senders. These results are recorded in [the frame RPC report](public/data/frame-rpc-probe.json). They establish preflight capability, not inclusion or receipt gas. The browser's existing `eth_simulateV1` action still hits the public proxy's method restriction. See [devnet funding and RPC access](docs/devnet-access.md) and reproduce with `node scripts/probe-frame-rpc.mjs`.

Read [architecture and threat boundaries](docs/architecture.md), [source/fixture provenance](docs/provenance.md), [design direction](docs/design.md) and the [Alchemy audit](docs/alchemy-audit.md). Local verification is not a security audit. User-controlled devnet spending is capped, but experiments can still lose test assets and keys.
