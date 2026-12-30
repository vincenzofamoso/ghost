# Separate devnet-1 wallet

Build this source revision and open **Devnet-1 wallet** in the extension footer.
The page opens in its own tab. The old vault and website provider remain on
devnet-0; this is an explicit new profile, not a network switch for old accounts.
The currently linked v0.3.0 release predates this feature.

Create a new identity, export its encrypted file, generate a receiving address
and preserve its discovery envelope. Only use test ETH from the devnet-1 faucet.
Preparing a spend uses the new 40-byte leanSPHINCS public key/message and
6,772-byte signature. Export a fresh backup after signing before approving a
submission. Check the receipt to establish the actual payment.

Keys stay in this tab's worker; closing the tab clears them. The page has its
own encrypted-file recovery, separate from the legacy vault, recovery phrase,
passkey and auto-lock settings. Keep its backup and passphrase separately.
Foreign or old backups cannot replace its identity. Failed or unknown submission
outcomes are not retried automatically; the public expected hash is retained
locally for receipt reconciliation.

The profile is `ghost-hegota-devnet-1-v1`, chain `702633016`, with genesis
`0x7dac4ac0870055e4944c45803ed0fedfb860324968dba9300bdc84a7cf2c94a4`.
ML-KEM-1024 discovery uses an explicit, unregistered GHOST experimental suite.
The 222-byte account is GHOST's own CREATE2 design. PQ-only native-ETH spending
is implemented; sponsorship, AND mode, token sweeps, reference-account derivation
and public-announcer scanning are not enabled here.

The browser worker and packaged MV3 page have offline tests. Public read-only
calls verify the proof/account acceptance controls, but `eth_call` can return
success for a failed payment frame. Included frame receipts, exact runtime and
the exact native transfer event are required before reporting payment. There is
no measured GHOST funded devnet-1 round trip yet; this remains experimental.
