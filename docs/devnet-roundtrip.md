# Measured PQ-only first spend

On 17 December 2026, headless Chromium used GHOST's browser UI and cryptographic
worker to create a fresh recipient, derive an output, export an encrypted backup
and discovery envelope, fund the output, prepare its real leanSPHINCS proof,
preflight it and submit it once. Recipient secrets stayed in the worker. A
one-shot local wallet adapter held the separate disposable faucet-funded key
outside the browser and repository; the shipped relay has no signer.

Network: Hegotá devnet-0, chain `705632405`. Account version:
`ghost-pqsab-experimental-v3`. The recipient policy was PQ-only.

- Output: `0x7fF78F7Cd9685de05be1D72877DC3ecdEe5EE347`.
- [Funding transaction](https://dora.hegota-devnet-0.ethpandaops.io/tx/0xae7ee3bcf9115d7c59767d0786f287b28d88a21b4f9dd8146fdbbcc9f651ddfa):
  0.003 test ETH, block 22,418.
- [First-spend transaction](https://dora.hegota-devnet-0.ethpandaops.io/tx/0x79be1d4a6e87b2e555dfea2cbd9a796166afeb716d761ac9ace4704da25ae77c):
  block 22,422, transfer 0.0001 test ETH back to the existing funding wallet.
- All four frame statuses were `0x1`. The 317-byte deployed runtime exactly
  matched the runtime committed by the deployment frame. The account nonce
  became 2 (creation plus frame-transaction processing).
- The SENDER frame emitted the exact native-ETH Transfer event. The destination
  balance increased by `100000000000000` wei; the sender balance decreased by
  that amount plus the actual fee `903666006325662` wei. The maximum fee budget
  was 0.002 test ETH.

| Frame | Execution gas | State gas | Frame gas |
| --- | ---: | ---: | ---: |
| leanSPHINCS PROOF | 21,300 | 0 | 21,300 |
| DEFAULT / CREATE2 deployment | 15,373 | 485,010 | 500,383 |
| VERIFY | 594 | 0 | 594 |
| SENDER | 12,373 | 0 | 12,373 |

Transaction gas was **903,666**, including transaction accounting and the
calldata floor; it is not just the sum of frame gas. Effective gas price was
`1000000007` wei. This is one experiment to an existing destination, not a
mainnet fee quote or a fresh-destination benchmark.

Public evidence: [round-trip report](../public/data/ghost-roundtrip.json) and
[raw public receipt fixture](../test/fixtures/ghost-roundtrip-receipt.json).
Reproduce the read-only verification without any key, funding or broadcast:

```sh
node scripts/verify-roundtrip.mjs
```

## Failures retained and corrected

The v1 [included transaction](https://dora.hegota-devnet-0.ethpandaops.io/tx/0xeff5470e4d7873f18040b7e28bec56582173aabeae524a1934f0f8a53db8b394)
deployed the account and reported successful frames, but did not make the
payment. Its caller guard allowed only `ENTRY_POINT`; a SENDER frame originates
from the sender instead. The destination balance check caught the no-op. v3
checks the correct caller separately in VERIFY and SENDER, and payment display
now requires the exact native-transfer event plus committed runtime equality.

A larger v2 correction passed call/estimate preflight but was rejected by the
public mempool for its state-gas budget. No inclusion is claimed. v3 uses PUSH0
to reduce the runtime and fits the original 500,000 deployment state-gas cap.
Read-only preflight cannot prove mempool admission.

The three test outputs received a total of 0.009 test ETH from the dedicated
wallet. The two earlier outputs and the successful output retain their remaining
test balances; no automatic sweep, upgrade or recovery was performed. Their
encrypted backups and public discovery data are preserved outside Git. Existing
experimental accounts are immutable: the code correction applies to new
outputs. Version checks prevent older backups from silently deriving new
addresses with different account code.

This validates one self-funded PQ-only GHOST layout. AND mode has read-only
preflight evidence, not inclusion evidence. Sponsored spending, an upstream
reference-prefix measurement, production security, anonymity and mainnet
support remain outside this experiment. Spending reveals the claim key and
links the output to its public meta-address. Inclusion can reorganize.
