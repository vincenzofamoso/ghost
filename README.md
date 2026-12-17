# GHOST · Stealth Address Framework

A research application for post-quantum stealth-address discovery, counterfactual account derivation and experimental devnet spend planning. This is not a production privacy wallet. Spent outputs in the bootstrap proposal become linkable to the recipient meta-address.

The implementation follows the public PQ Stealth Account Bootstrap draft and records its own experimental choices separately from upstream measurements. No mainnet operation, shared signer or user key custody is included.

Development: Node.js 22; `npm ci`, `npm test`, `npm run dev` (scripts supplied with the application milestone).
