# GHOST: Hegota Stealth Wallet

A browser-based wallet for Hegota with one-time receiving addresses, hybrid payment discovery and post-quantum spending. Keys stay in the browser. Spending reveals the claim key and links the output to the recipient's public meta-address.

The product goal is to implement Sirius's [original PQ Stealth Account Bootstrap proposal](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803), including its explicit spend-time disclosure boundary. See [proposal scope and implementation coverage](docs/proposal-scope.md) for the target workflow and remaining gaps.

Public repository: `vincenzofamoso/ghost`. No shared signer, production wallet keys, mainnet operation or autonomous agent service.

This source revision also includes a separate [Hegota devnet-1 wallet](docs/devnet-1.md)
at `devnet1.html`, available from the original wallet and packaged extension.
It uses the updated signing/proof format and its own encrypted backups. Existing
devnet-0 wallets remain on their original profile. Devnet-1 funded inclusion is
not yet measured. The separate profile is included in extension v0.4.0.

## Browser extension

The Chrome/Brave extension lives in [extension/](extension/) alongside the website, web wallet and protocol code. Its encrypted local vault, funding account, stealth receiving, faucet, visual guide and website approval flow are maintained in this repository.

**[Download the extension](https://github.com/vincenzofamoso/ghost/releases/tag/extension-v0.4.0)** and follow the [installation and upgrade instructions](extension/README.md#install). Source, tests and packaging are public; no repository invitation is needed.

To build it from the repository root:

```sh
npm ci --prefix extension --ignore-scripts
npm run test:extension
npm run build:extension
npm run test:extension:browser
npm run test:extension:railgun
npm run test:extension:transfers
```

The extension has its own lockfile and build output. Its unpacked build is `extension/dist/`; the ZIP and checksums are in `extension/artifacts/`. The existing root commands continue to build and test the website and web wallet. CI checks both applications, including isolated local-chain extension transfers.

## Run

Node.js 22.13+ and Anvil v1.8.1 are required for the full test suite. Browser checks use system Chrome (`CHROME_BIN` can override it).

```sh
npm ci --ignore-scripts
npm test
npm run dev
npm run test:browser
npm run test:site
npm run build
```

The development server binds `127.0.0.1:19041`; the production preview command uses port 19042. All test chains use isolated random loopback ports. `npm run probe` performs read-only devnet checks and a state-overridden simulation attempt; it never broadcasts.

## Website and wallet

The public entry page is `index.html`: a project overview, interactive payment lifecycle, technology explanation, measured evidence and research boundaries. `docs.html` is a searchable technical guide with primary sources, reproducible commands and privacy details. `lab.html` retains the working identity, receiving and spending workspace. All three are built by Vite, with relative assets for the existing `/ghost/` hosting path.

The overview and guide load no cryptographic worker, connect no wallet and make no RPC requests. Their navigation and content remain accessible without JavaScript. The lab's RPC resolves to the same bounded relay path as before. Site checks cover mobile/desktop layouts, lifecycle keyboard controls, guide search, copy, links, no-JavaScript content and experiment consistency; the separate lab browser suite covers real cryptography with simulated transaction outcomes.

## Included

- Real ML-KEM-768 + secp256k1 discovery and a 1,303-byte draft meta-address.
- Counterfactual CREATE2 addresses using an original GHOST account prefix, full-address recipient scanning and source-pinned factory code.
- PQ-only and AND hybrid frame plans with real leanSPHINCS signing/verification in a browser worker.
- Installed-wallet test funding, optional experimental ERC-5564 announcements, bounded discovery scans and explicit balance checks.
- Encrypted research backups; no telemetry or server key custody. Web keys stay
  in worker memory; the separate devnet-1 page saves public submission records
  locally for reconciliation.
- A same-origin, method-limited devnet relay with no keys, needed because the public RPC omits browser CORS headers.
- Reth preflight with a corrupt-proof control, one-shot type-6 spends, explicit research consent, local hashes, native-transfer evidence and block-boundary balance checks.
- Scope-aware evidence, primary source links and recorded capability failures.

## Measured scope and remaining limits

The upstream draft has no assigned scheme ID or fixed reference account prefix. GHOST's scheme ID, key derivation label, account bytes and single-native-call format are experimental choices documented in [architecture](docs/architecture.md). Sponsored/token-only spending is not implemented.

A browser-generated, self-funded PQ-only first spend completed on Hegotá devnet-0 in [block 22,422](https://dora.hegota-devnet-0.ethpandaops.io/tx/0x79be1d4a6e87b2e555dfea2cbd9a796166afeb716d761ac9ace4704da25ae77c). The four-frame transaction deployed the 317-byte v3 account and transferred 0.0001 test ETH to an existing destination. All frame statuses, exact committed runtime, native transfer log and balance accounting were verified. Total measured gas was 903,666; fee was 0.000903666006325662 test ETH. See [the public evidence](public/data/ghost-roundtrip.json) and [experiment notes](docs/devnet-roundtrip.md).

Recheck the evidence without a wallet or any writes:

```sh
node scripts/verify-roundtrip.mjs
```

The first v1 experiment included all frames but did not transfer funds because its caller guard skipped the SENDER frame. That failure is retained in the evidence. The corrected v3 runtime distinguishes VERIFY's entry-point caller from SENDER's sender caller. Backups and discovery envelopes are version-checked; keep older backups, whose outputs must not be rederived with new bytecode.

The author's published proof verifies locally and its transaction hash is reproduced exactly. Anvil covers funding/CREATE2/runtime behavior, not frame opcodes. Browser wallet/RPC regression responses are simulated; the separate round-trip evidence above is a real devnet transaction. AND mode passes read-only preflight, but has no GHOST on-chain inclusion measurement. Sponsored/token-only spending remains unimplemented. One PQ-only devnet experiment does not establish an audit, privacy guarantee or production readiness.

The public proxy omits `eth_simulateV1`. The UI now uses Reth `eth_call`/`eth_estimateGas` and refuses a client that accepts a corrupt proof; it rechecks preflight before submitting. Estimates do not prove mempool acceptance or inclusion. See [devnet access](docs/devnet-access.md); reproduce the 16 read-only virtual-balance checks with `node scripts/probe-frame-rpc.mjs`.

Read [architecture and threat boundaries](docs/architecture.md), [source/fixture provenance](docs/provenance.md), [design direction](docs/design.md) and the [Alchemy audit](docs/alchemy-audit.md). Local verification is not a security audit. User-controlled devnet spending is capped, but experiments can still lose test assets and keys.
