The reference-spend.json record is public Ethereum devnet transaction data,
retrieved from the official Hegota devnet-1 RPC on 2026-12-30. It was produced
independently by Sirius's lifecycle runner, not by GHOST.

Transaction: 0x072cd29f4e40661ac33b7fca643991d3876b2b9d0914614aa6f3f1268bad68be

Reference report:
https://github.com/siriusthemaster/erc8441-hegota-lifecycle/blob/main/runs/devnet1-20261230T104116Z/report.md

The regression reproduces its 40-byte SHAKE256 signing message, 32-byte
transaction identity and leanSPHINCS verification with GHOST's pinned SDK.
It does not count this transaction as a GHOST payment or reference-account
compatibility result for GHOST's own counterfactual account.
