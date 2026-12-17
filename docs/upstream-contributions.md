# Upstream contributions

## Hypertree

[PR #2](https://github.com/Sudhanshu-Bharti/hypertree/pull/2) adds a version-pinned
EIP-8141 encoding example and a regression vector for the proposal author's public
devnet transaction. Submitted from `vincenzofamoso`; acceptance and merge remain
upstream decisions. The example explicitly distinguishes the current draft from
the historical Hegotá hashed-key wire format.

## Kohaku Rust: proposed interoperability tests

Coordination request:
[#209 comment](https://github.com/ethereum/kohaku-rs/issues/209#issuecomment-7806874907).
Posted from `vincenzofamoso` on 17 December 2026 with the required `AI:X` disclosure.
Status at submission: issue open, unassigned, no JS stealth bindings in the inspected
default branch. No feature implementation or PR has been submitted for this scope.

Source inspected: `ethereum/kohaku-rs` default branch `master`, commit
`50fc8a9458b0b2431cc169c3e162fb23640b26f6`.
[CONTRIBUTING](https://github.com/ethereum/kohaku-rs/blob/50fc8a9458b0b2431cc169c3e162fb23640b26f6/CONTRIBUTING.md)
requests assignment for existing issues and design discussion for public API changes.
Wait for maintainer assignment and coordinate with the proposal's author before
implementing the proposed bindings/test work.

### Prepared test plan

The existing `crates/stealth/tests/interop.rs` already runs as Rust on native and
through `wasm-bindgen-test` in Firefox. It exercises transaction construction and
mocked announcement scanning. Proposed JS tests should cover the generated binding
boundary rather than merely repeat those Rust assertions.

| Area | Prepared checks | Dependency |
| --- | --- | --- |
| Published payment | Import matching tracking key and meta-address; scan `tests/fixtures/payment.json`; match expected address | Agreed import/export API |
| Account derivation | Separate synthetic 32-byte secret; compare derived public meta-address with native Rust; announce and scan a payment | Agreed `Account`/sender bindings |
| Serialization | Exact public byte-array values and lengths; compare unsigned registration/announcement calldata and chain ID | Agreed JS object representation |
| Malformed input | Truncated/oversized arrays, invalid encodings, wrong recipient and view tag; no match where specified | Agreed `null` versus `Error` contract |
| View-only scanning | Valid tracking import finds owned payment; mismatched tracking/meta-address rejected | Resolution of issue's tracking-export question |
| Runtimes | Same deterministic assertions in Node and browser using generated packages | Stealth WASM build target and CI scope agreed |

Important fixture distinction: `tests/fixtures/mod.rs` uses an explicit 128-byte
keygen seed. Existing `interop.rs` notes that `Account::from_secret` cannot reproduce
it. Keep the historical fixture unchanged, use the agreed tracking/meta-address
import route for that vector, and use a separate fixture for the 32-byte account API.

No proposed test requires RPC access, wallet signing, a funded account or real user
secrets. Test failures must not print exported spend keys or tracking secrets.
Do not claim Node/browser JS compatibility until the agreed bindings exist and the
tests actually pass. Existing upstream test commands are documented in
[`crates/stealth/tests/README.md`](https://github.com/ethereum/kohaku-rs/blob/50fc8a9458b0b2431cc169c3e162fb23640b26f6/crates/stealth/tests/README.md);
they were inspected, not executed during this coordination step.
