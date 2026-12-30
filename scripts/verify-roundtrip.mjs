// Read-only reproduction of the recorded experiment. No wallet, key or writes.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { keccak256, toHex } from "viem";
import { rpcClient, inspectSpend } from "../src/network.mjs";
import { requireEvidenceContext } from "../src/interop-profiles.mjs";
import { runtimeHashes } from "../src/interop.mjs";
const evidence = JSON.parse(await readFile(new URL("../public/data/ghost-roundtrip.json", import.meta.url)));
requireEvidenceContext(evidence);
const rpc = rpcClient();
const code = await rpc("eth_getCode", [evidence.sender, toHex(evidence.spend.blockNumber)]);
assert.equal(keccak256(code), evidence.account.runtimeCodeHash);
const { receipt, result } = await inspectSpend(rpc, {
  hash: evidence.spend.hash, sender: evidence.sender, destination: evidence.destination,
  amount: evidence.spend.amountWei, runtime: code, frameCount: evidence.spend.frames.length,
});
assert.equal(receipt.blockHash, evidence.spend.blockHash);
assert.equal(Number(BigInt(receipt.gasUsed)), evidence.spend.gasUsed);
assert.equal(result.paymentVerified, true);
assert.equal(Number(BigInt(await rpc("eth_getTransactionCount", [evidence.sender, receipt.blockNumber]))), evidence.account.nonceAfter);
assert.deepEqual(receipt.frameReceipts.map((frame) => ({
  status: frame.status, gasUsed: Number(BigInt(frame.gasUsed)),
  executionGasUsed: Number(BigInt(frame.executionGasUsed)), stateGasUsed: Number(BigInt(frame.stateGasUsed)),
})), evidence.spend.frames.map(({ mode, ...frame }) => frame));
assert.equal(result.feeWei, evidence.spend.feeWei);
assert.equal(result.balanceEvidence.destinationDeltaWei, evidence.spend.amountWei);
assert.equal(String(-BigInt(result.balanceEvidence.senderDeltaWei)),
  String(BigInt(evidence.spend.amountWei) + BigInt(result.feeWei)));
console.log(JSON.stringify({ hash: evidence.spend.hash, verifiedAt: new Date().toISOString(),
  profile: evidence.profile, network: evidence.network, provenance: evidence.provenance, runtime: await runtimeHashes(code),
  paymentVerified: true, gasUsed: evidence.spend.gasUsed, feeWei: result.feeWei,
  scope: "Read-only receipt, committed code hash, native transfer log and block-boundary balance verification. Inclusion is not finality." }, null, 2));
