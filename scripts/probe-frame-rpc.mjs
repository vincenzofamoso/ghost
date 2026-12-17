// Read-only capability checks. No funding-wallet key, transaction broadcast,
// account deployment, background polling, or production configuration changes.
import { writeFile } from "node:fs/promises";
import { identity, generateOutput, signPlan, destroy } from "../src/stealth.mjs";
import { makePlan, rpcTransaction, DEVNET_ID } from "../src/frames.mjs";
import { RPC } from "../src/network.mjs";

const upstream = "*reth*";
const report = {
  checkedAt: new Date().toISOString(), endpoint: RPC, upstream,
  scope: "Read-only calls and estimates with virtual sender balances. No broadcasts, frame receipts or inclusion evidence.",
  chainId: null, client: null, results: [], passed: false,
};
let requestId = 0;
async function request(method, params = []) {
  const response = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ERPC-Use-Upstream": upstream },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++requestId, method, params }),
    signal: AbortSignal.timeout(15000), redirect: "error",
  });
  const body = await response.json();
  return {
    http: response.status, ...(Object.hasOwn(body, "result") ? { result: body.result } : {}),
    ...(body.error ? { errorCode: body.error.code,
      error: String(body.error.message ?? "RPC rejected request")
        .replace(/https?:\/\/[^\s"']+/g, "[endpoint]").slice(0, 300) } : {}),
  };
}

// Reth's call/estimate request dialect uses from, executionGas and stateGas.
// Omit blobVersionedHashes: [] because some clients misclassify it as a blob tx.
function callRequest(tx) {
  const call = rpcTransaction(tx);
  delete call.blobVersionedHashes;
  delete call.nonceKeys;
  delete call.sender;
  call.frames = call.frames.map(({ gasLimit, stateGasLimit, ...frame }) => ({
    ...frame, executionGas: gasLimit, stateGas: stateGasLimit,
  }));
  return call;
}

try {
  const chain = await request("eth_chainId");
  if (BigInt(chain.result ?? 0) !== BigInt(DEVNET_ID)) throw Error("Wrong devnet chain ID");
  report.chainId = DEVNET_ID;
  report.client = (await request("web3_clientVersion")).result ?? null;
  for (const mode of [1, 2]) {
    let owner;
    try {
      owner = await identity(undefined, mode);
      const output = generateOutput(owner.meta);
      const tx = makePlan(output, {
        destination: "0x" + "12".repeat(20), amount: 1000000000000n,
      });
      await signPlan(owner, output, tx);
      const valid = callRequest(tx);
      const corrupt = structuredClone(valid);
      corrupt.frames[0].data = corrupt.frames[0].data.slice(0, -2) +
        (corrupt.frames[0].data.endsWith("00") ? "01" : "00");
      const changed = structuredClone(valid);
      changed.nonce = "0x1";
      const virtualBalance = { [output.address]: { balance: "0x2386f26fc10000" } };
      for (const method of ["eth_call", "eth_estimateGas"]) {
        for (const [name, call, state] of [
          ["valid", valid, virtualBalance], ["corrupt-proof", corrupt, virtualBalance],
          ["changed-nonce", changed, virtualBalance], ["unfunded", valid, {}],
        ]) {
          const result = await request(method, [call, "latest", state]);
          const accepted = result.http === 200 && result.errorCode === undefined &&
            (method === "eth_call" ? result.result === "0x" :
              /^0x[0-9a-f]+$/i.test(result.result ?? "") && BigInt(result.result) > 0n);
          const rejection = {
            "corrupt-proof": /proof frame failed/i,
            "changed-nonce": /nonce too high/i,
            "unfunded": /VERIFY frame failed|insufficient funds/i,
          }[name];
          const rejected = result.errorCode !== undefined &&
            rejection?.test(result.error ?? "") === true;
          report.results.push({ mode, method, case: name, ...result,
            expected: name === "valid" ? "accepted" : "rejected",
            passed: name === "valid" ? accepted : rejected });
        }
      }
    } finally { destroy(owner); }
  }
  report.passed = report.results.length === 16 && report.results.every((r) => r.passed);
  if (!report.passed) process.exitCode = 1;
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
}
if (process.env.REPORT_PATH)
  await writeFile(process.env.REPORT_PATH, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
