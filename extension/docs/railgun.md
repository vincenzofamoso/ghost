# RAILGUN private funding

GHOST includes a native-ETH RAILGUN integration as a separate funding module. It preserves the original [PQ Stealth Account Bootstrap](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803) account, discovery and spending implementation.

The flow is:

1. Review a deposit from the conventional funding account.
2. RAILGUN Relay Adapt wraps ETH and shields the wrapped token.
3. Scan private notes on the device and distinguish total from spendable balance.
4. Select an owned GHOST receiving account, amount and maximum broadcaster fee.
5. Approve local proof generation and submit through a RAILGUN broadcaster. The funding account never self-signs withdrawals.
6. Reconcile the canonical transaction receipt, then use GHOST's existing receiving and spending flow.

The extension illustrates all six stages. Exploring the flow does not connect providers, load the SDK, create a RAILGUN wallet, infer a successful payment or send a transaction. The private balance stays “not synchronized” until an actual scan completes. Withdrawal preparation does not generate a proof or broadcast. Each approval is single-use and expires; changed networks, contract code, implementation slots and locked sessions invalidate it.

## Current activation state

`src/railgun-policy.mjs` ships an empty `RAILGUN_DEPLOYMENTS` registry. Both Hegota devnet and Ethereum mainnet are inactive. Neither an RPC's claim to support a fork, a website request, a storage flag nor a remote configuration can enable transfers. The wallet does not bridge real ETH into Hegota devnet or treat matching hexadecimal addresses on different chains as interchangeable.

Hegota reaching Ethereum mainnet is not sufficient on its own. A release must verify the final frame transaction format, verifier/precompile addresses and account runtime against GHOST, plus RAILGUN's SDK, contracts, artifacts, POI infrastructure and broadcaster interoperability. This module does not claim a mainnet private-funding round trip or automatic activation at an unknown fork date.

## Reviewed activation procedure

1. Update the active extension network through `src/config.mjs`. The core frame chain ID and RPC now derive from that module. Preserve old account versions and receiving envelopes; final fork changes may require a new account implementation. Existing encrypted backups are bound to their original chain, including legacy backups without an explicit field.
2. Review the pinned SDK's `NETWORK_CONFIG` for the destination network. Record the exact proxy, its implementation code and storage slot, Relay Adapt, wrapped native token and GHOST factory. Capture runtime code hashes; do not guess contract addresses or deployment blocks.
3. Pin genesis and activation block hashes, and a canonical successful four- or five-frame GHOST acceptance transaction. Verify native payment evidence and account bytecode independently before recording its transaction hash. Runtime activation rechecks every frame's successful status.
4. Review HTTPS RPC, POI and artifact origins, any SDK data-indexing origins, explicitly pinned WSS Waku peers and trusted broadcaster **0zk addresses**. Native ETH must be supported through the classic Relay Adapt path; this module does not implement the SDK's EIP-7702-only routes.
5. Build a candidate manifest as a JSON array with the fields validated by `requireRailgunProfile`. Run `node scripts/railgun-readiness.mjs --manifest /path/to/reviewed-profile.json --chain 1`. This is read-only. Without a manifest the command reports the shipped inactive state and exits 2.
6. Perform separately authorized canary shielding, synchronization, POI spendability, broadcaster fee/proof submission, withdrawal and subsequent GHOST spending against the final fork. Validate the broadcaster dependency overrides and circuit/prover behavior in Chrome. A read-only deployment check does not establish those results.
7. Only then add the reviewed profile to the compiled registry, rerun tests and privacy/security audits, and publish a new signed-off release. `scripts/package.mjs` rejects a profile for a different wallet chain and derives explicit network permissions from enabled profiles. It adds no wildcard RPC permissions or remote JavaScript permission.

A profile supplies `enabled`, `chainId`, `networkName`, `genesisHash`, `activationBlock`, `activationBlockHash`, `ghostAcceptanceTx`, `ghostAcceptanceFrames`, `contracts`, `rpcUrls`, `poiNodes`, `artifactOrigins`, `wakuPeers` and `trustedFeeSigners`. Each contract pin supplies `role`, `address` and `codeHash`. The SDK adapter additionally requires an `implementation` role and the proxy's `storage: { slot, value }` pin. `sdkDataOrigins` is optional but must be reviewed before allowing any extra indexing endpoint. No deployment secrets belong in this manifest.

## Persistence and recovery

The original wallet mnemonic remains inside the signer worker. A random RAILGUN encryption key, wallet ID, private address and bounded submission journal are saved inside the existing encrypted vault and its backups. They are not returned in normal status responses or exposed to websites.

The SDK's IndexedDB values receive an additional AES-256-GCM layer with a domain-separated HKDF key and record-key authentication. This includes indexed notes and balances. Index keys remain local database metadata. Cached notes can be rebuilt after recovery; preserve the latest encrypted vault backup to retain wallet metadata and pending submissions. Restoring against another chain is refused.

The journal is persisted before broadcasting. Unknown or submitted withdrawals block new RAILGUN operations until reconciliation. An unknown submission requires a matching transaction hash, exact relay calldata digest and a canonical receipt. GHOST does not generate a fresh replacement withdrawal automatically. The Waku transport may retransmit the same encrypted request; protocol nullifiers prevent that request from spending twice. Closing or locking GHOST terminates the offscreen worker instead of waiting behind a long proof.

## Dependencies and browser execution

The integration pins Wallet SDK 11.3.5, shared-models 8.2.3, Waku broadcaster client 10.0.1 and snarkjs 0.8.1. Their local JavaScript and engine WASM dependencies are bundled. Proving uses snarkjs's single-thread option to avoid dynamically generated worker scripts. Node VM evaluation is unavailable, and the CSP permits neither JavaScript `eval` nor remote scripts.

On an activated network, the SDK can download circuit WASM and proving keys from its artifact gateway; it verifies their compiled-in hashes. These are not redistributed in GHOST's ZIP. Circuit downloads and local proving must be included in the live Chrome acceptance run. The release remains an unpacked extension, not a Chrome Web Store approval or remote-code-policy certification.

The lockfile overrides vulnerable SDK transitive packages, including HTTP/WebSocket libraries and libp2p components. The Waku client's older peer range is overridden to the pinned Wallet SDK; bundled API compatibility is checked, but live network interoperability remains an activation requirement. The installed tree currently has no critical/high audit findings; low/moderate legacy dependency findings still require review at activation. Build-time dependency success is not a security audit.

RAILGUN funding does not change the original proposal's spend-time identity disclosure. See [security and recovery](security.md) and [proposal scope](proposal-scope.md).

## Verification

- `npm test` covers deployment gating, bytecode/implementation changes, wrong chains, owned destinations, fee limits, cancellations, approval expiry, journal-before-send, uncertain submissions, proof interruption and encrypted IndexedDB operations.
- `npm run test:railgun` loads the packaged MV3 extension and real SDK under its production CSP. It covers the inactive UI, six-step map, forged-action rejection, mobile layout, broadcaster API loading, actual private-wallet creation, encrypted persistence/restore and zero external requests.
- Existing browser and isolated local-transfer suites cover the original wallet behavior. Controller transaction tests use mocked SDK sessions and RPCs; offline SDK tests do not establish a live shield/unshield or Groth16 private-spend round trip.

Primary references: [Wallet SDK](https://docs.railgun.org/developer-guide), [native shielding](https://docs.railgun.org/developer-guide/wallet/transactions/shielding/shield-base-token), [native unshielding](https://docs.railgun.org/developer-guide/wallet/transactions/unshielding/unshield-base-token), [broadcasters](https://docs.railgun.org/developer-guide/wallet/broadcasters).
