# Hegota devnet-1 profile

This source revision adds an explicit devnet-1 wallet at `devnet1.html`, also
packaged as a separate page in the extension. It does not change an existing
devnet-0 wallet, migrate its seed or funds, or enable devnet-1 in the extension's
website provider. The legacy vault, funding account and connected-site approvals
remain on their original chain. The released v0.3.0 archive predates this work.

## Network and account identity

| Item | Pinned value |
| --- | --- |
| Profile | `ghost-hegota-devnet-1-v1` |
| Account version | `ghost-pqsab-devnet-1-v1` |
| Chain ID | `702633016` / `0x29e15438` |
| Genesis | `0x7dac4ac0870055e4944c45803ed0fedfb860324968dba9300bdc84a7cf2c94a4` |
| RPC | `https://rpc.hegota-devnet-1.ethpandaops.io` |
| Discovery | Explicit local ML-KEM-1024 + secp256k1 suite; not registered as scheme 3 |
| Meta-address | `0x47480101` tag + 1,634-byte discovery address + 40-byte public claim key |
| Signing | Pinned `@hypertree/core` sphincs160; 40-byte public key and message, 6,772-byte signature |
| Account | GHOST's own 222-byte CREATE2 runtime; single native-ETH call, PQ-only |

Network identity requires both chain ID and genesis. A reset network is refused.
The canonical CREATE2 factory is checked against the existing pinned code hash.
The full raw public key is committed in the account and supplied in the new
length-prefixed HASCLAIM claim. The zero 40-byte message binds the claim to this
transaction's canonical signing hash. The sender-only call guard is preserved.

Signing uses SHAKE256 of `0x06 || RLP(elided transaction)`, producing 40 bytes.
The user-facing transaction ID is its first 32 bytes. Proof elision sets flag
`0x40` and replaces proof bytes with their four-byte big-endian length. The old
Keccak/hashed-claim devnet-0 format remains separate.

These choices follow the deployed devnet-1 encoding, not later devnet-2 fixture
assumptions. They do not claim compatibility with Sirius's account layout or
mnemonic derivation. In particular, this is not the native SET_KEY EOA flow.
AND mode, sponsorship, token sweeps and public-announcer scanning are not enabled
in this new profile. Discovery uses the envelope shared by the sender.

## Use and recovery

1. Open the devnet-1 page from the original wallet, or the extension footer.
2. Create a fresh identity. Export an encrypted backup before funding.
3. Generate a receiving address and save its discovery envelope. Send only
   devnet-1 test ETH; the official faucet is linked in the page.
4. To receive from another sender, share the devnet-1 meta-address and import
   their discovery envelope. Export an updated backup after discovery.
5. Prepare a payment. GHOST checks chain/genesis, factory/runtime, balance,
   nonce, local signature and RPC rejection of a corrupted proof.
6. Export the updated backup to preserve the signing-request count. Review the
   amount, destination and fee budget, then explicitly submit once.
7. Check the saved transaction hash. Payment requires successful frame receipts,
   exact runtime and the native transfer event for the reviewed amount.

This page keeps keys only in its worker until the page closes or the session is
cleared. It does not use the extension's existing encrypted vault, BIP-39 phrase,
auto-lock settings or passkey. Its encrypted file and passphrase are the recovery
method. Foreign/legacy backups are refused before replacing an open identity.
Old seeds are not reinterpreted; discovery and signing have new domain labels.

The transfer cap is 0.01 test ETH and the UI fee budget is 0.002 test ETH.
Reviews expire after two minutes. Submission records contain public transaction
data only, are saved locally before sending, and survive reload for reconciliation.
Unknown outcomes are never automatically retried. Spending discloses the claim
key and links outputs spent under it, including on this new network.

## Evidence and reproducibility

```sh
npm test
npm run test:devnet1:browser
npm run probe:devnet1
npm run build
npm run build:extension
npm --prefix extension run test:devnet1
```

The independent, publicly included Sirius transaction in
`test/fixtures/devnet1/reference-spend.json` reproduces exactly: both canonical
hash and signature verification pass. This is an encoding/signature regression,
not a GHOST transfer measurement.

The read-only probe uses disposable public test seeds and temporary state
overrides. The deployed RPC accepts the valid GHOST proof/account verification,
rejects a corrupted proof, and rejects a mismatched account claim. It also
demonstrates that `eth_call` can return success after a failed SENDER frame.
Neither that call nor a gas estimate establishes a completed payment. The public
RPC currently disables `eth_simulateV1` and `debug_traceCall`.

Browser tests use the real WASM signer and discovery code. Transaction outcomes
in browser automation are simulated; the test network is not funded or written.
The local instruction model checks account branches and stack semantics without
claiming independent client coverage or gas measurement. A GHOST devnet-1 funded
inclusion/restore round trip has **not** been measured. The historical devnet-0
receipt remains labelled devnet-0; it is not reused as new-network evidence.

Primary sources:

- [Official devnet-1 genesis configuration](https://github.com/ethpandaops/ethereum-devnets/blob/master/networks/hegota/devnet-1/config/network-config/genesis.json).
- [Pinned deployed-fork specification](https://github.com/ethereum/execution-specs/tree/370d8cba/src/ethereum/forks/bogota).
- [Devnet-1 frame encoding and proofs](https://github.com/ethpandaops/spamoor/tree/eef5212/txtypes).
- [Independent lifecycle measurement](https://github.com/siriusthemaster/erc8441-hegota-lifecycle/blob/main/runs/devnet1-20261230T104116Z/report.md).
