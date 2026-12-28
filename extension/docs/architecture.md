# Extension boundaries

The product target is Sirius's [original PQ Stealth Account Bootstrap proposal](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803). [Scope and coverage](proposal-scope.md) records the receiving/first-spend workflow, the proposal's spend-time disclosure and implementation gaps.

The interface follows GHOST's existing Host Grotesk, charcoal and orange design. Its compact dashboard leads with the account and balance; full-window views handle receiving, signing and backups. Keyboard focus, readable labels and narrow layouts take precedence over decoration.

The private wallet lives in an extension-owned offscreen document. Secrets remain in a dedicated worker. Local storage contains an authenticated encrypted vault; no unlock password, recovery phrase or private key is placed in extension storage. The wallet locks after inactivity and on browser restart. Signing requires an exact, expiring approval. No content script or website can call the vault interface.

The funding account uses standard BIP-39/BIP-44 derivation at address index 0. Address index 1 supplies the seed to the existing GHOST identity implementation. Stealth receiving addresses include randomness: their discovery envelopes must be saved with the encrypted backup. A recovery phrase restores keys; discovering old payments additionally needs their envelopes or announcement history.

Core source is pinned to `vincenzofamoso/ghost` commit `0d8eb4cd7d5866817fc63f1003f4647d96276a11`. Its account, frame encoding, discovery, verification and vault algorithms are reused. Their protocol identifiers and versioned backup formats remain intact.

The extension's v0.2.1 source was consolidated from development revision `ac7f4ac7443f89c718067021df124d3f14d8b319` into this repository's `extension/` directory. The copied `src/core/` modules remain self-contained and pinned to that core revision; consolidation changes repository layout, not account derivation, vault storage or protocol behavior. The root web application and extension use separate lockfiles and build outputs.

The in-page provider carries public requests only. Chrome supplies the requesting origin; a page-supplied origin is never trusted. Origins need explicit connection approval before account exposure or signing. Approval pages display the origin, transaction destination, value, calldata and maximum fees. Wrong-chain requests, raw hash signing and arbitrary RPC URLs are rejected. The RPC is restricted to Hegota chain 705632405.

Transaction history records a locally calculated hash before a broadcast. Unknown submissions remain pending reconciliation and are never automatically resubmitted. A conventional receipt and a GHOST frame payment have separate verification paths.
