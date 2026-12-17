# GHOST research implementation

GHOST implements a browser-held disposable recipient, hybrid stealth discovery and an experimental PQ Stealth Account Bootstrap account. It is not a production wallet and has no independent security audit.

## Sources and experimental choices

- [Bootstrap draft](https://github.com/siriusthemaster/ERCs/blob/pq-stealth-account-bootstrap/ERCS/erc-draft_pq_stealth_account_bootstrap.md), discussed [16 December 2026](https://ethereum-magicians.org/t/pq-stealth-account-bootstrap-spend-a-stealth-address-with-one-frame-transaction-draft-erc/30803).
- [ERC-8441](https://ercs.ethereum.org/ERCS/erc-8441), implemented with the author's pinned `erc8441-ts` 0.2.0 package.
- [EIP-8141](https://eips.ethereum.org/EIPS/eip-8141) and the Hegotá devnet-0 RPC transaction format. The published proof fixture authenticates the exact signature hash and identifying transaction hash used here.
- `@hypertree/core` 0.2.0, JSR revision 11, pinned tarball plus lockfile integrity. Its 36-byte key / 5,646-byte signature format verifies the published Hegotá proof. The package pins lean-sphincs `1758c48e152ca22317b8e680242301505db44a19`; EIP-8141 names `e03316dff00781c6e11a9ddaba15d3f6b63a87d5`. A byte-for-byte proof verification is tested rather than assuming compatibility from a package name. Do not silently upgrade to the new 40-byte profile.

The frame encoder targets the older Hegotá hashed-key claim layout authenticated by the published transaction fixture. It is not the length-prefixed raw-key claim layout in [EIP-8141 revision 17e5043](https://github.com/ethereum/EIPs/blob/17e50434e1fa956e166e6904da52d7d704b8ed87/EIPS/eip-8141.md#proof-frames). Local verification of that historical vector does not establish acceptance of a new plan by every current devnet client. Updating profiles requires matching account claim semantics and fresh execution evidence, not only changing the proof bytes.

The draft leaves `SCHEME_ID` and `ACCOUNT_INITCODE_PREFIX` TBD. GHOST does not claim either is standardized. Its scheme ID is `uint256(keccak256("GHOST/PQSAB/research/v1"))`, not scheme 3. It uses ERC-8441's scheme-3 hybrid discovery building blocks under this experimental announcement ID.

Recipient base keys use `deriveKeys(master32)` from `erc8441-ts`. The leanSPHINCS seed is `keccak256(UTF8("GHOST/research/lean-key/v1") || master32)`. This is GHOST's research derivation label, not a claim of compliance with the companion draft key hierarchy. The public meta-address is the base 1,250 bytes followed by verifier (20), claim key (32) and mode (1), total 1,303 bytes.

## Discovery

Each sender draws a fresh ephemeral secp256k1 scalar and 32 bytes of ML-KEM encapsulation randomness with the platform CSPRNG. The library generates the ERC-8441 announcement contribution. GHOST computes the same hybrid shared secret with the library's combiner, derives `salt = keccak256("PQSAB/salt/v1" || ss)`, commits `keccak256(verifier || claim_key)`, mode and optional one-time EC address in the init code, and computes CREATE2 under the canonical deterministic factory.

Scanners first validate schema, chain, experimental scheme ID, lengths and view tag. They recompute the full counterfactual address; a tag match alone is insufficient. A public discovery envelope can be passed directly to a recipient. The optional ERC-5564 announcement is a separate wallet transaction after funding. No ERC-6538 registration is performed, because the scheme ID and reference prefix remain draft choices.

## Experimental account

`src/account.mjs` contains an original assembler and reproducible fixed prefix. The constructor copies the runtime plus immutable `key_id || mode || ec_addr` suffix into code. The v3 account acts in a type-6 transaction whose sender and resolved frame target equal itself. VERIFY requires EIP-8141's `ENTRY_POINT` as caller; SENDER requires the sender/account itself as caller. Other external calls return without effect. The original v1 entry-point-only guard made SENDER a no-op; the first included experiment exposed this and is retained in the evidence.

VERIFY requires exactly 52 calldata bytes, checks their hash against the immutable commitment, requires the pinned leanSPHINCS verifier and `HASCLAIM(verifier, claim_key, TXPARAM(SIG_HASH))`, then requires the one-time EC claim in AND mode. It calls APPROVE with the frame's allowed scope. Ordinary receive calls return without effect.

SENDER accepts one packed native-ETH call: destination (20 bytes) and amount (32 bytes), then calls that destination with empty calldata. This is deliberately narrower than the draft's general batch interface. There is no owner, upgrade, token sweep, arbitrary calldata, key rotation or recovery. Factory bytecode is pinned by hash before preparing and broadcasting.

The v3 fixed runtime prefix is 264 bytes; with 53 immutable bytes the deployed runtime is 317 bytes. PUSH0 keeps deployment state gas within the tested public-mempool budget. This is a GHOST layout, not the author's unpublished reference layout. A PQ-only full-prefix first spend is measured in [the round-trip report](../public/data/ghost-roundtrip.json); AND-mode inclusion remains unmeasured.

## Frame transaction

The self-paid layout is leanSPHINCS PROOF, optional EC PROOF, DEFAULT factory deployment (omitted for an already deployed matching account), VERIFY with payment/execution approval, then SENDER. All proofs sign the canonical EIP-8141 signature hash. The identifying transaction hash uses the ordered concatenation of individual proof digests as specified by EIP-8141. The fixture test reproduces an actual published hash and validates its signature.

Requested first-spend budgets: PQ proof 21,300 execution; optional EC proof 3,100 (3,000 verification plus 100 warm access); deploy 65,000 execution / 500,000 state; verify 10,000 execution; sender 50,000 execution / 250,000 state. These are caps for an experiment, not measured gas. The PQ-only v3 layout has actual inclusion evidence; the same caps are not an AND-mode inclusion measurement. The default maximum total fee is 0.002 test ETH, capped at 0.005; native transfer and funding are capped at 0.01 test ETH each.

The UI does a fresh chain, nonce, balance, factory and account-code check, signs and verifies locally, then requires Reth preflight and an explicitly consented submission. Preflight uses unmodified state, requires rejection of a corrupt proof, calls the complete valid plan and obtains a bounded gas estimate; it repeats immediately before submission. No ECDSA-spending fallback, auto-retry or background polling exists. The historical HTTP 406 `eth_simulateV1` result is retained in `public/data/devnet-probe.json`; the UI now uses the working call/estimate route. Pending/uncertain attempts block another plan. Receipts must match the local hash and expected frame count; every frame must succeed. Top-level status does not establish success or failure. Even successful frame statuses do not establish a completed payment: the UI requires the exact native-ETH transfer log in the SENDER frame and matching committed account code. It displays sender/destination balances at the inclusion block boundaries and actual receipt gas/fee. Other transactions can affect block-boundary balances. Inclusion is not finality.

Simulation evidence must contain exactly the requested block/call and a result for every planned frame. Missing, extra or malformed frame results cannot establish success. A complete successful simulation is labeled simulated, never included, and does not submit a transaction. Changing spend inputs clears the simulation display and discards any delayed response for the previous plan.

## Keys and backups

The Web Worker owns private key material. The page receives public identities and public transaction artifacts. No key goes to a server, wallet connection, storage API, telemetry or log. The site has no analytics and self-hosts assets. A same-origin relay forwards only allowlisted JSON-RPC methods to the pinned devnet because the upstream omits browser CORS headers. It has no signer, credentials, dynamic upstream URL or request-body logging. Its public route has body/rate limits; raw submissions must be capped, blob-free type-6 transactions on chain 705632405. The relay sees public transaction material and queried addresses; this remains a trust and privacy dependency. Signed frame transactions reveal their proofs only on explicit devnet submission or RPC simulation. The worker is deterministic cryptographic application code, not an AI agent.

Encrypted backups use PBKDF2-SHA256 (260,000 iterations, 16-byte random salt), AES-256-GCM (12-byte random IV) and authenticated domain context. Passphrases must have 12–256 characters. The encrypted payload contains the master seed, mode, account version, discovery envelopes and local signing counter. Discovery envelopes also bind the account version. Unsupported versions or incompatible outputs are rejected without replacing the loaded identity; old outputs must never silently be rederived with new bytecode. Backups are not a guarantee against weak passphrases or compromised browsers. Funds sent after a backup need discovery envelopes or chain scanning to be found again. A browser download cannot prove the user saved the file.

GHOST imposes 100 signing requests per loaded research identity. Restoring an older backup can roll back that counter, so it is not an enforceable lifetime cap across copies. The underlying profile also has its own finite signing limit. Use disposable keys. Memory clearing is best effort; JavaScript and WASM do not offer a complete erasure guarantee.

## Privacy limits

The spend publishes the claim key, linking the output to a known public meta-address and other outputs spent under that key. Sender knowledge, exported derivation plans, reused destinations, RPC logs and public registration can create additional links. A scanner can find payments and learns timing and counts. No anonymity or private-payment guarantee is claimed. The app does not support mainnet, encryption of onchain content, sponsored/token-only spends or a production recovery scheme.

## Validation scope

Node tests cover fresh discovery, full-address mismatches, foreign identities, policy, bound proofs, the published proof/hash fixture, encrypted-backup authentication, network guards, receipt interpretation and account instruction branches. Local Anvil verifies funding before deployment, CREATE2 address/runtime equality and harmless ordinary calls. It does not implement EIP-8141 and is not used to claim a full frame-spend result. The small instruction model checks GHOST stack/branch logic without gas; it is not an independent client implementation. Browser checks run real cryptography with simulated wallet/RPC balances and submission outcomes. The separate [round-trip experiment](devnet-roundtrip.md) used real browser-generated keys, wallet funding, preflight and type-6 submission on the public devnet.
