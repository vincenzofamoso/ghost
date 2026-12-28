# Provenance

Primary proposal: [Sirius's original PQ Stealth Account Bootstrap proposal](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803). Implementing this proposal is GHOST's product goal; [scope and coverage](proposal-scope.md) distinguish the implemented paths from remaining work.

Draft: https://github.com/siriusthemaster/ERCs/blob/pq-stealth-account-bootstrap/ERCS/erc-draft_pq_stealth_account_bootstrap.md (CC0). The GHOST account bytecode is original, with its deviations documented separately.

The test fixture `test/fixtures/upstream-frame.json` was read from the public Hegotá RPC on 17 December 2026. It contains public transaction fields for `0x07bca45e7307f34a83d773454dc785b63dd924cfd8d74891c34e4300fe92c9da`, cited in the proposal. Public proofs are test vectors, not secret signing keys; no script rebroadcasts them. The fixture represents the author's migrated-EOA spend, without GHOST's deployment frame.

Author lifecycle repository, inspected at `7d3988e77f2d6df6569d5fde6b02ce90cf839466`: https://github.com/siriusthemaster/erc8441-hegota-lifecycle (MIT).

Author harness, inspected at `5ba5acda4472c1daeaa150c919c0dbda666e3413`: https://github.com/siriusthemaster/ecrecover-lockout-harness (MIT). Neither repository's runtime secrets, signed-transaction corpora or worker configurations were copied into GHOST.

Browser signer: https://jsr.io/@hypertree/core@0.2.0, JSR tarball revision 11, integrity pinned in package-lock.json. Source inspected in https://github.com/Sudhanshu-Bharti/hypertree at `76926f7a07916e1690fb3fe2b2071bfdb2f0b2c4`. Its MIT/Apache licenses ship inside the dependency. The public fixture verifies under its pinned 36-byte public-key profile; no claim is made for the newer sphincs-160 profile. The package and underlying scheme remain under review.

The canonical factory code read on 17 December 2026 has Keccak hash `0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989` (69 bytes). The same public bytecode is used only as a local Anvil fixture. No public factory or account was deployed by this project.

Host Grotesk font is bundled under SIL OFL; see public/fonts/OFL-hostgrotesk.txt. GHOST's mark and schematic are original SVG/CSS. No third-party project branding or reference artwork is shipped.
