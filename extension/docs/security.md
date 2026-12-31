# Wallet security and recovery

GHOST is a local, self-custodial wallet. The funding account is an ordinary secp256k1 Ethereum account. Stealth accounts use the existing GHOST account and frame implementation, pinned in [the architecture notes](architecture.md). Connecting a website exposes only the funding account, after approval. The extension supports Hegota chain **705632405**; it does not switch to Ethereum mainnet or accept website-supplied RPC endpoints.

The [original bootstrap proposal](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803) explicitly discloses spend-time linkability. Spending reveals the claim key and links the spent output to a known public receiving identity and other outputs spent under that key, even when the destination is fresh. Self-funding may expose a link earlier. See [product scope](proposal-scope.md).

## Keys and backups

- A 24-word BIP-39 phrase is generated using the browser's cryptographic random source. Import accepts valid English BIP-39 phrases. The funding account is `m/44'/60'/0'/0/0`; index 1 supplies the GHOST identity seed. The index-1 key is a derivation input, not an additional spending account in the interface.
- The password encrypts the vault with AES-256-GCM and PBKDF2-SHA256 at 600,000 iterations (OWASP 2023 guidance), with fresh salt and IV on every save. Vaults and backups from releases up to 0.3.3 used 260,000 iterations: they still open, and an unlocked legacy vault is re-sealed once at the current strength. Older backup files stay at their original strength until you download a fresh backup. Only the encrypted envelope and public website permissions are stored in Chrome local storage. Chrome sync storage is not used.
- Optional passkey unlock (Security card) uses the WebAuthn PRF extension with user verification required. The authenticator's PRF output, derived through HKDF-SHA256, wraps the wallet password with AES-256-GCM; only that wrapped copy, the credential ID and the PRF salt are stored, in Chrome local storage on this device. Unlocking with a passkey runs the normal password unlock, including attempt backoff. The password is checked before a passkey is created, and it is still required to reveal the recovery phrase or erase the wallet. Passkeys without PRF support are refused. A passkey that syncs through a password manager takes its PRF secret with it, so the wrapped password is as safe as that passkey account. Removing passkey unlock deletes the wrapped copy; the credential itself is deleted in browser or device settings. Erasing or restoring a wallet removes passkey unlock.
- Unlocked keys stay in a dedicated worker owned by an offscreen extension document. Closing the popup preserves that document; explicit lock, inactivity or browser restart removes the unlocked session. Service-worker suspension does not move keys into persistent storage.
- The session also ends when the operating system reports a locked screen (Chrome `idle` permission; most systems report this before sleep) and after 12 hours even with continuous activity. Because timers can fire late after sleep, every key-host request re-checks the deadline.
- Unlock, recovery-phrase reveal and device erase share one password attempt counter: after three failures each further failure doubles the wait from 5 seconds up to 5 minutes, and a correct password clears it. This limits guessing through the wallet interface only. The counter lives in extension storage, so it does not protect a copied vault against offline guessing; password length and the key derivation are the protection there.
- JavaScript and browser memory are not hardware-backed secret storage. Existing native key objects are freed and mutable key buffers cleared on lock; the browser controls garbage collection of immutable strings.
- Save the encrypted backup after generating receiving addresses or signing. It includes recovery phrase, receiving envelopes, signing usage and transaction history. Keep the password separately. Anyone who obtains a decrypted phrase controls the accounts.
- A phrase alone restores the same funding account and stealth identity. It does **not** recreate random, unpublished payment envelopes or restore the signing-usage journal. Restore the latest encrypted backup when possible. Announcement discovery keeps a scan cursor in the vault and resumes from it in 2,048-block queries; an imported wallet starts from the first block of the network.
- Extension backups use a distinct authenticated payload schema. The website wallet's older identity-only backup is not an extension backup. It cannot be imported as a replacement for the extension's phrase-based funding wallet.
- Reset requires the existing password. It deletes this device's wallet and permissions, not blockchain assets. Downloading a backup does not prove that a user safely retained it.

## Website approvals

The provider implements a restricted EIP-1193 interface and EIP-6963 discovery. It coexists with another injected wallet. Only top-level HTTP(S) pages receive the provider. Chrome's sender URL determines the permission origin; page-supplied origins are ignored. The content script cannot invoke vault commands or read extension storage. Browser permissions are limited to storage, offscreen signing, a fixed RPC host and provider injection.

Connection is per origin and funding account. Each transaction, personal message and typed-data signature requires its own expiring extension approval. Transactions show destination, amount, calldata and maximum fee. Recognized token approvals and transfers show raw token units; token metadata and a contract's behavior are not certified by this display. Typed data and message signatures can authorize off-chain actions or asset permissions: read them before approving.

The wallet refuses raw hash signing, raw-transaction signing and broadcasting from websites, unsupported transaction fields, alternate chains, state overrides and arbitrary RPC endpoints. Native transfers are capped at 0.01 ETH and fee budgets at 0.005 ETH. Stealth reviews contain unsigned plans. Only an explicit approval signs and preflights the plan, and its hash is saved before signed data reaches RPC preflight or broadcast. Preparing or cancelling a review consumes no signing slot. Approved signing attempts use the existing conservative limit of 100 signatures per persisted wallet; a failed preflight still consumes a slot. Restoring stale data or using the same identity elsewhere cannot be prevented by a local vault counter.

## Submission recovery

A reviewed transaction is single use, expires after two minutes and is checked again for nonce and balance changes. Its locally calculated hash is encrypted into history **before** broadcast. Every broadcast error is treated as an unknown outcome, including structured errors such as “already known.” There is no automatic retry. A pending sender remains blocked from another submission until reconciliation observes its receipt. This favors avoiding accidental duplicate payments over availability; unresolved transactions may require investigation by hash.

Funding receipts are checked against their canonical block. Stealth payments additionally require the existing frame-count, account-code and native-transfer evidence. Receipt inclusion does not establish finality. RPC responses remain a trust boundary; there is no light client in this extension. No telemetry, remote JavaScript, server-held signing key or third-party analytics is included.

## Verification scope

The automated suite covers encrypted persistence and recovery, origin permissions, isolated-worker lifecycle, approval expiry, conventional signatures, local EVM transfers and the existing GHOST frame fixtures. Live Hegota verification is read-only. It does not establish a live funded stealth round trip for this extension. This release has not received an independent security audit or Chrome Web Store review.

Platform references: [Chrome offscreen documents](https://developer.chrome.com/docs/extensions/reference/api/offscreen), [extension CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy), [EIP-1193](https://eips.ethereum.org/EIPS/eip-1193), [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963).

## Separate devnet-1 page (v0.4.0)

The footer opens an explicit devnet-1 profile in its own tab, on chain
702633016. The vault, funding account and connected-site provider described
above remain on devnet-0. The separate page keeps keys in its own worker and
uses an encrypted file plus passphrase for recovery; it does not inherit the
vault's recovery phrase, passkey or automatic lock. Closing its tab clears its
keys. See [devnet-1 recovery and verification limits](devnet1.md).

## Destination checks and hidden balances (v0.4.1)

The send form checks the destination locally before review. A malformed address,
a mixed-case address whose EIP-55 checksum does not match, or the sending
account itself blocks review. An address equal to a known one (this wallet's
accounts, labels and history) is named. An address that shares the first and
last four hex characters with a known address but differs in between gets an
address-poisoning warning; it is a warning, not a block, and it cannot catch a
look-alike of an address GHOST has never seen. Recent destinations come from
this wallet's encrypted history and fill the exact stored address.

Hide balances is a display setting stored in the extension page's local
storage. It masks amounts on the wallet, RAILGUN and history screens only.
Review and approval screens always show the real amount and fee.
