# GHOST: Hegota Stealth Wallet

A Chrome/Brave extension with an encrypted local vault, its own Hegota funding account, stealth receiving accounts and explicit website approvals. It uses the existing GHOST frame-signing core and includes its WebAssembly locally.

This is the extension package in the [public GHOST repository](https://github.com/vincenzofamoso/ghost). The website, web wallet and protocol implementation live at the repository root; extension development and releases are maintained here.

This source revision adds a [separate devnet-1 wallet page](docs/devnet1.md),
opened from the footer. It has its own encrypted-file recovery and new profile;
the existing vault and website provider remain on devnet-0. The v0.3.0 archive
linked below predates this feature.

The product goal is to implement Sirius's [original PQ Stealth Account Bootstrap proposal](https://ethereum-magicians.org/t/erc-8578-pq-stealth-account-bootstrap/30803). Its spend-time disclosure is part of that design: spending reveals the claim key and links the spent output to the published receiving identity. [Proposal scope and coverage](docs/proposal-scope.md) records the implemented paths and remaining work.

## Install

1. Download `ghost-wallet-extension-0.3.3.zip` and `SHA256SUMS` from the public [extension release](https://github.com/vincenzofamoso/ghost/releases/tag/extension-v0.3.3).
2. Extract the ZIP. Keep the extracted `ghost-wallet-extension` folder in a stable location.
3. Open `chrome://extensions` in Chrome, or `brave://extensions` in Brave.
4. Turn on **Developer mode**, choose **Load unpacked**, and select the extracted folder containing `manifest.json`.
5. Pin **GHOST: Hegota Stealth Wallet** to the toolbar and open it.

The unpacked package is installable now. It is not a Chrome Web Store listing. Updates require downloading the new package and reloading the extension; back up your wallet first. Do not remove and reinstall without a backup, because removing an extension deletes its local storage. Keep the same install path when replacing an unpacked build.

The RAILGUN update preserves the existing vault schema, funding account derivation and GHOST receiving accounts. Existing users should replace the contents of their existing unpacked folder and click **Reload**, preserving the same path. Building into a different folder and installing it separately creates a separate extension installation.

## First use

- Create a wallet with a password of at least 12 characters, import a BIP-39 recovery phrase, or restore an encrypted GHOST **extension** backup.
- Download your encrypted backup and reveal/save your recovery phrase before adding funds. The encrypted backup also preserves receiving envelopes and transaction history.
- The **funding account** holds native ETH and signs ordinary website requests. The fixed network is **Hegota, chain ID 705632405**. It does not handle Ethereum mainnet assets.
- Choose **Get test ETH** to open the official ethPandaOps faucet with your funding address prefilled. Follow its browser-mining and claim instructions, then return and check your funding balance. GHOST opens the faucet in a separate tab; it does not mine or claim in the wallet.
- **Learn** opens a six-step visual guide: faucet, fresh receiving address, public funding, local discovery, approved spend and receipt verification. It uses your selected receiving account, saved history and balances you request. Reading the guide sends no transactions. See [the illustrated walkthrough](docs/stealth-walkthrough.md).
- Choose **New receiving address** to create an owned stealth account. **Fund** prepares a transfer from the funding account; **Spend** prepares the GHOST frame transaction from that receiving account. All sends require review and approval.
- Share your stealth receiving identity with a compatible GHOST sender. Import its payment envelope, or use **Discover payments** for recent published announcements. Preserve envelopes in fresh backups.
- Practice funding from your own account creates a public on-chain link to that receiving address. Stealth receiving is not a mixer: senders, amounts and withdrawals remain visible. The guide distinguishes public transfers from local ownership matching.
- Connected websites must request permission before seeing the funding address. Review each transaction or signature in the extension approval tab. Disconnect sites from the wallet dashboard.
- Use **History → Check transaction inclusion** to reconcile saved submissions. Unknown outcomes are not automatically retried. Balances and history refresh only when requested.
- The wallet locks after five minutes without wallet activity by default (choose 1, 5, 15 or 30 minutes in the wallet) on browser restart, when the screen locks, and after 12 hours at most. Repeated wrong passwords add a growing wait. Closing the popup keeps the unlocked session until that deadline. Use **Lock** to end it immediately.
- Optionally turn on **passkey unlock** in the Security card to unlock with Touch ID, Windows Hello or a security key (PRF support required). It works on this device only; keep your password and encrypted backup.

The native transfer limit is **0.01 ETH**, with a **0.005 ETH** maximum fee budget. The funding account uses conventional Ethereum signatures; GHOST stealth accounts use the pinned GHOST signing flow. Read [security and recovery](docs/security.md) before funding, including phrase-only recovery limits and the independent-audit status.

## Private funding with RAILGUN

The **RAILGUN** screen includes a six-step funding map and the integration for native shielding, private balances and broadcaster-submitted withdrawals to an owned receiving account. It keeps the original GHOST spending flow. Transfers remain disabled until a reviewed deployment profile for the active wallet network is published; no mainnet activation date or live private-funding round trip is claimed. See the [integration and activation guide](docs/railgun.md).

The module uses the existing encrypted vault for its recovery metadata and additionally encrypts indexed note values. It does not share signing keys with a server. Read the integration guide for its RPC, POI, Waku and proof-artifact behavior when a network is activated.

## Develop and verify

Requires Node.js 22+, npm and Chromium for the browser checks. Python 3 packages the release ZIP. Local transfer checks additionally require `anvil` on `PATH` (or `ANVIL_BIN`).

```sh
git clone https://github.com/vincenzofamoso/ghost.git
cd ghost/extension
npm ci --ignore-scripts
npm test
npm run format:check
npm run build
npx playwright install chromium
npm run test:browser
npm run test:railgun
npm run test:transfers
```

`dist/` contains the unpacked production extension. `artifacts/` contains its ZIP, `SHA256SUMS` and local browser results. Browser tests use a publicly known fixture phrase, never a funded wallet. The transfer suite patches a **separate** extension copy to a loopback-only Anvil chain. It does not modify the release ZIP or broadcast to Hegota. Never use fixture accounts for funds.

Architecture and upstream provenance are documented in [docs/architecture.md](docs/architecture.md). No signing credentials, RPC API keys or application server are required to build or install the extension.

## License and release source

GHOST-authored code under `extension/` is **GPL-3.0-only**; see [LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party components retain their original licenses and attribution. This grant does not change the license of the website or other files outside `extension/`.

Each installable archive includes the GPL text, third-party notices and `SOURCE.txt` identifying the exact source revision. The same GitHub release provides a source archive with the extension source, build scripts, dependency lockfile and installed production dependency packages, including their available sources and license files. Use the pinned lockfile and the development commands above to rebuild. Circuit proving artifacts are not redistributed.
