# Product goal: PQ Stealth Account Bootstrap

GHOST's product goal is to implement Sirius's [original PQ Stealth Account Bootstrap proposal](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803). The [original draft](https://github.com/siriusthemaster/ERCs/blob/pq-stealth-account-bootstrap/ERCS/erc-draft_pq_stealth_account_bootstrap.md) defines the intended workflow. This extension uses the pinned core described in [architecture](architecture.md).

The target is a counterfactual receiving account committed to a post-quantum spending policy before deployment. A sender transfers and announces; the recipient discovers the payment and spends through proof, deployment, verification and execution frames in one EIP-8141 transaction. Later spends omit deployment. The proposal covers PQ-only and AND-hybrid modes and self-paid or sponsored spending.

## Privacy boundary

A normally received, unspent output need not expose its link to the published receiving identity. Spending reveals the claim key, linking the spent output to that identity and other outputs spent under the same key. This disclosure does not depend on withdrawing to a known main wallet. Self-funding creates an earlier public link. Amounts, timing and other transaction activity remain public.

The wallet must explain this boundary before spending. Privacy that survives spending is not an acceptance criterion of this original proposal. The walkthrough's self-funded transfer demonstrates the lifecycle rather than establishing recipient privacy.

## Current coverage and remaining work

- Fresh receiving accounts, encrypted envelope persistence, local discovery, PQ-only and AND-hybrid plan preparation, and self-paid native-ETH frame spending are implemented.
- The core uses GHOST-specific scheme and account identifiers and a historical Hegota proof profile. It is not advertised as interoperable with a final standard.
- Sponsored/token-only sweeps and general batch execution are not implemented. They remain gaps toward broader proposal coverage.
- The public website's recorded PQ-only round trip is separate evidence. This extension has automated, browser and local transfer checks, but no live-funded end-to-end stealth transfer measurement of its own.
- Upstream scheme IDs, proof profiles and reference account revisions must be tracked explicitly. Existing receiving accounts and backups must retain their versioned interpretation.

Full implementation of the proposal must only be claimed after the remaining paths and compatibility requirements are verified. See [security and recovery](security.md) for operational limits.
