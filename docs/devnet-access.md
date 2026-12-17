# Devnet funding and RPC access

Network: Hegotá devnet-0, chain ID `705632405`.

The operator's public faucet is
<https://faucet.hegota-devnet-0.ethpandaops.io/>. On 17 December 2026 it advertised
a minimum claim of 1 test ETH and required CAPTCHA validation before mining.
The separate agent faucet requires authenticated ethPandaOps Panda access.
No operator credentials, unlocked accounts or genesis-wallet keys are used.

The dedicated operational funding wallet is stored outside this repository with
owner-only permissions. It is separate from the browser-held recipient identities.
No funding key or seed belongs in this documentation or in application releases.

## Confirmed faucet funding

On 17 December 2026, headless Chromium completed the public faucet's normal
verification, proof-of-work mining and claim flow. Mining stopped after reaching
the minimum reward of 1 test ETH.

- Recipient: `0xBF2710F0e2C0940F55853765Bb0AD244c6c79811`.
- [Claim transaction](https://dora.hegota-devnet-0.ethpandaops.io/tx/0xda8eb94acdda742a93ac4448ac9a9f34d2a5a608c69c6bb18321d5d86d67de39):
  `0xda8eb94acdda742a93ac4448ac9a9f34d2a5a608c69c6bb18321d5d86d67de39`.
- Independently checked through the Reth RPC route below: chain ID `705632405`,
  receipt status `0x1`, block `22343`, transaction value `1000000000000000000`
  wei and recipient balance `1000000000000000000` wei at verification.

This confirms funding of the operational wallet. The later successful
[stealth-account first spend](devnet-roundtrip.md) is a separate experiment.

## Tested public RPC route

Endpoint: <https://rpc.hegota-devnet-0.ethpandaops.io>.
Select a Reth backend using the documented eRPC header:
`X-ERPC-Use-Upstream: *reth*`.
The operator's [public inventory](https://config.hegota-devnet-0.ethpandaops.io/api/v1/nodes/inventory)
also lists individual node URLs, but the tested direct endpoints require authentication.

The public proxy's [method allowlist](https://github.com/ethpandaops/hegota-devnets/blob/master/kubernetes/devnet-0/erpc/values.yaml)
allows `eth_call` and `eth_estimateGas`, but omits `eth_simulateV1`.
The 406 simulation response is therefore a proxy capability limit.
The browser and relay now use `eth_call`/`eth_estimateGas`, pin Reth, and require
a rejected corrupt-proof control. Structured JSON-RPC validation errors from
eRPC can use HTTP 500; the relay preserves these instead of labeling every
non-200 response an outage. Historical `eth_simulateV1` results remain available
as unsuccessful capability evidence.

Reth accepts full frame call requests with `from` identifying the sender,
frame limits named `executionGas` and `stateGas`, `maxFee` as the total fee budget,
and `maxPriorityFeePerGas`. These are RPC request fields, not changes to the
signed transaction's RLP encoding. No per-gas `maxFeePerGas` field is supplied.

Reproduce the read-only checks:

```sh
REPORT_PATH=/tmp/ghost-frame-rpc.json node scripts/probe-frame-rpc.mjs
```

The script generates disposable identities and virtual balance overrides. Both
PQ-only and AND plans must pass call/estimate checks; corrupt proofs, changed
nonces and unfunded senders must be rejected. It never reads the funding wallet
or calls `eth_sendRawTransaction`. Reports omit private seeds and raw signed plans.

The successful checks establish a usable preflight route, not chain inclusion or
measured receipt gas. The estimates are conservative limits. Nethermind returned
success for several negative controls during discovery and is not selected for
this check. AND mode requires 3,100 gas for the EC proof: 3,000 verification plus
100 warm access. A 3,000-only budget was rejected by the tested clients.
