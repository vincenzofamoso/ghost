# Follow a stealth payment

Open **Learn** in the wallet, or open `wallet.html?view=learn` in a full extension tab. The six-step guide works before setup as an explanation and, after unlock, uses your actual selected receiving account. It does not mark steps complete just because you clicked through them.

The guide links to Sirius's [original PQ Stealth Account Bootstrap proposal](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803), GHOST's product target. See [scope and coverage](proposal-scope.md) for remaining implementation gaps.

```mermaid
flowchart TD
  I[Public receiving identity] --> R[Sender adds fresh randomness]
  R --> A[Fresh receiving address]
  R --> E[Payment envelope]
  F[Hegota faucet] -->|Practice ETH| W[Your funding account]
  W -->|Public practice transfer| A
  E -. Local ownership check .-> L[Your device recognizes the account]
  K[Keys stay on your device] -.-> L
  A -->|Approved Hegota frame spend| D[Chosen destination]
  D --> V[Verify canonical receipt and expected transfer]
```

## 1. Get practice funds

**Get test ETH** opens the [ethPandaOps Hegota faucet](https://faucet.hegota-devnet-0.ethpandaops.io/) with the funding address in its supported `address` query parameter. The [Hegota network portal](https://hegota-devnet-0.ethpandaops.io/) links to this service. Only the public address is shared when you open it; no wallet connection, recovery phrase or signature is required by this integration.

The faucet currently uses browser mining followed by a claim. Start and complete that flow on the faucet page, following the operator's current limits, then return and choose **Check funding balance**. The wallet does not run a miner, request a claim automatically or claim that a balance came from the faucet. Faucet availability and reward settings belong to its operator. These are Hegota practice funds, not Ethereum mainnet ETH.

## 2. Create a fresh address

Your wallet has private keys stored in its encrypted vault and a public receiving identity that can be shared with compatible senders. The identity is not an address to fund. A sender generates a fresh receiving address and envelope using that identity and fresh randomness. The practice guide creates an address owned by your wallet locally, then saves its envelope before displaying it. No account contract is deployed just by viewing or generating an address.

Choose **Create fresh receiving address**, select it in the walkthrough and save a current encrypted backup. The phrase restores the identity; the backup additionally preserves random receiving envelopes and history.

## 3. Fund it

**Fund selected receiving account** opens the existing transfer review with that address prefilled. Enter a small amount, review destination and maximum fee, then approve. Navigating the guide or opening a review sends nothing.

This practice transfer visibly links your funding account and the fresh address on-chain. Stealth receiving avoids publishing a simple association to the recipient's public identity in the normal sender-to-recipient flow; it does not hide transaction participants, amounts, timing or later withdrawals. There is no mixer or anonymity guarantee in this interface.

## 4. Recognize ownership

The receiving wallet matches a payment envelope using local viewing material. Addresses generated in this wallet are already known. **Scan announcements** continues from the last scanned block in 2,048-block queries, so announcements older than the latest window are still found; a wallet created here starts at its creation block and an imported wallet starts at the first block of the network. **Import a payment envelope** covers envelopes delivered separately. Neither operation spends funds. A zero-new-payments scan does not erase accounts already known to the wallet; it also does not mean no older payments exist.

## 5. Approve the frame spend

Choose a destination and amount using **Prepare a spend from this account**. The illustrated sequence explains ownership proof, an extra proof in combined mode, optional account creation, account permission verification and payment execution. Creation is omitted for an already deployed account. The actual unsigned review lists the frames prepared for that exact spend rather than assuming every spend has the same shape.

Only approval signs the plan. Its hash is persisted before signed preflight data or a broadcast leaves the wallet. Approved preflight failures keep that hash for reconciliation; cancelling an unsigned review consumes no signing slot. Preflight success does not prove inclusion.

The map and the actual spend review explain the proposal's disclosure: spending reveals the claim key and links the spent output to the published receiving identity and other outputs spent under that key. Choosing a fresh destination does not remove this link.

## 6. Check the result

**Check saved receipts** reconciles the selected account's saved stealth spend. Ordinary funding receipts do not count as a stealth payment. Submitted, unknown, failed and included results stay distinct. A stealth payment is marked included only after the canonical receipt, planned frames, account code and exact native transfer match. Inclusion is not finality.

Balance labels are snapshots from your last requested refresh, with its time displayed. The wallet does not continuously poll. The public transfer lane, local ownership lane, status badges and prepared frame list explain different evidence; none is a promise that the network has finished processing.
