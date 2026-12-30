# Product goal: PQ Stealth Account Bootstrap

GHOST's product goal is to implement Sirius's [original PQ Stealth Account Bootstrap proposal](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803). The [original draft](https://github.com/siriusthemaster/ERCs/blob/pq-stealth-account-bootstrap/ERCS/erc-draft_pq_stealth_account_bootstrap.md) describes the mechanism; [architecture](architecture.md) records GHOST's pinned implementation choices and deviations.

The target workflow is a fresh counterfactual receiving account that commits to a post-quantum spending policy before deployment. A sender transfers and announces a payment. The recipient discovers it and makes the first spend through one EIP-8141 transaction containing ownership proof, account deployment, verification and execution. Later spends omit deployment. The proposal includes PQ-only and AND-hybrid authorization, plus self-paid and sponsored spending paths.

## Privacy is part of the proposal's scope

Before spending, a normally received output need not publish a link to the recipient's public meta-address. The spend reveals the claim key and makes that output linkable to the known meta-address and other outputs spent under the same key. This disclosure occurs even when the destination is a fresh address. Self-funding and other public activity can expose a link earlier.

GHOST must explain that boundary at receiving, spending and in product descriptions. Persistent anonymity after spending is not an acceptance criterion of the original bootstrap proposal. Post-quantum authorization and announcement privacy are separate properties.

## Implementation coverage

| Proposal capability | Current GHOST coverage |
| --- | --- |
| Fresh counterfactual address and local discovery | Implemented with a pinned discovery library, GHOST-specific scheme ID and account prefix. Not a claim of final-standard interoperability. |
| Receive before account deployment | Implemented; ordinary funding does not deploy the account. |
| Self-paid first spend: proof, deploy, verify, execute | Implemented for a native-ETH transfer; the website has one recorded PQ-only on-chain round trip. |
| PQ-only and AND-hybrid modes | Both prepare/sign plans; GHOST's recorded on-chain measurement covers PQ-only. |
| Sponsored and token-only sweeps | Not implemented. Required work toward broader proposal coverage. |
| General batch execution | Not implemented; GHOST currently permits one native-ETH call. |
| Final scheme ID, account prefix and current draft compatibility | Track upstream revisions explicitly. Preserve existing account/backup versions; do not silently reinterpret prior outputs. |

The extension reuses a pinned GHOST core. Its own live-funded transfer validation is separate from the website's historical evidence. Full proposal coverage must not be claimed until the remaining paths are implemented and verified. Published upstream results do not establish GHOST execution results.

The [offline interoperability adapter](interoperability.md) pins GHOST's original
profile separately from Sirius's ML-KEM-1024 synthetic fixture profile. Both run
through the browser worker with explicit profile and provenance labels. This is
fixture compatibility evidence; existing wallets keep their original derivation
and account version.

The [separate devnet-1 profile](devnet-1.md) uses the deployed network's new
signing/proof format, ML-KEM-1024 discovery and an explicit new GHOST account.
It does not migrate old outputs or claim the reference account's derivation.
Its independent transaction-vector verification and read-only acceptance tests
are separate from the historical devnet-0 funded result; a GHOST devnet-1 funded
round trip remains unmeasured.
