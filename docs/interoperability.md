# Explicit GHOST and reference profiles

The offline adapter answers [Sirius's review](https://github.com/siriusthemaster/erc8441-hegota-lifecycle/issues/7#issuecomment-8216490924).
It uses GHOST's installed SDK/primitives and its actual browser worker. Reference
vectors are pinned byte for byte to upstream commit
`339b51f6cd1e332f171da11ed0a9d6c23667f0f6`, with SHA-256 checks and the upstream
MIT notice in `test/fixtures/interop/`.

| Profile | GHOST devnet-0 | Sirius fixture pack |
| --- | --- | --- |
| Explicit identifier | `ghost-devnet-0-v3` | `sirius-interop-339b51f` |
| Discovery | ML-KEM-768, 1,250 bytes | ML-KEM-1024, 1,634 bytes |
| Bootstrap meta-address | 1,303 bytes | 1,687 bytes |
| Scheme | GHOST research scheme | 3, only inside this fixture profile |
| Runtime | 317 bytes, GHOST v3 | 183 bytes, synthetic stand-in |
| Network label | `hegota-devnet-0` | `hegota-devnet-2` |
| Evidence provenance | measured historical experiment | synthetic/modelled |

Both currently use chain ID 705632405. The adapter requires an explicit profile,
network label and provenance; chain ID never selects these values. Scheme, suite
and address lengths must match the selected profile. It does not register a new
global SDK suite or replace historical scheme-3 derivation.

## What the adapter checks

- All 14 upstream derivation cases, using the existing installed Noble and
  erc8441-ts primitives, including sender/scanner agreement and exact named
  refusals. The reference key-derivation framing follows the published draft;
  it is separate from GHOST's original seed and lean-key labels.
- All 18 frame cases, translating explicit targets into GHOST's frame fields and
  using its RLP field encoder. Gas totals are models, not chain measurements.
- All 36 receipt cases, including no-op successful frames, balance deltas,
  runtime bytes, SHA-256, replay and explicit evidence context.
- The historical GHOST receipt is normalized separately. Runtime Keccak-256 and
  SHA-256 are recomputed from the same 317 bytes, rather than compared with one
  another. The native transfer log and committed recipient balance delta are
  required. Its nonce and runtime were re-read through read-only RPC on
  30 December 2026; the transaction remains the 17 December experiment.

The browser suite runs these 68 cases through `src/crypto-worker.mjs`, then
restores an original-profile backup and verifies that its identity and receiving
address survived the reference checks. New encrypted backups carry the GHOST
profile. Untagged legacy backups are accepted only with the existing explicit
account version. Unknown or foreign profile tags are refused before replacing
the open identity. The extension follows the same backup rule.

## Reproduce

```sh
npm test
npm run test:interop:browser
npm --prefix extension test
npm run build
npm run build:extension
```

The interop browser command serves locally, blocks external browser requests and
uses disposable keys. It does not sign or broadcast wallet transactions. Reference
support is an offline compatibility adapter, not a new live-wallet receiving or
spending mode. It does not migrate existing accounts, establish final-standard
interoperability, measure devnet-2 inclusion or enable sponsored/token-only
spending. The funding module remains outside this work.
