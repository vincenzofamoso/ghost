import {
  identity,
  generateOutput,
  signPlan,
  destroy,
} from "../src/stealth.mjs";
import {
  makePlan,
  rpcTransaction,
  assessReceipt,
  signatureHash,
} from "../src/frames.mjs";
import { rpcClient, assertDevnet, RPC } from "../src/network.mjs";
import { FACTORY } from "../src/account.mjs";
import { keccak256, toHex } from "viem";
import { writeFile } from "node:fs/promises";
const rpc = rpcClient(),
  report = {
    checkedAt: new Date().toISOString(),
    network: "hegota-devnet-0",
    rpc: RPC,
    operation:
      "read-only capability checks and state-overridden simulation; no transaction broadcasts",
    chainId: null,
    factory: null,
    simulation: [],
  };
try {
  await assertDevnet(rpc);
  report.chainId = 705632405;
  const code = await rpc("eth_getCode", [FACTORY, "latest"]);
  report.factory = {
    address: FACTORY,
    codeHash: keccak256(code),
    codeBytes: (code.length - 2) / 2,
  };
  for (const mode of [1, 2]) {
    let owner;
    try {
      owner = await identity(undefined, mode);
      const o = generateOutput(owner.meta),
        tx = makePlan(o, {
          destination: "0x" + "12".repeat(20),
          amount: 1000000000000n,
        });
      await signPlan(owner, o, tx);
      const request = {
        blockStateCalls: [
          {
            stateOverrides: {
              [o.address]: { balance: toHex(10000000000000000n) },
            },
            calls: [rpcTransaction(tx)],
          },
        ],
        validation: true,
        traceTransfers: false,
      };
      try {
        const result = await rpc("eth_simulateV1", [request, "latest"]);
        report.simulation.push({
          mode,
          stateOverride:
            "Virtual output balance 0.01 test ETH; no chain funding",
          result,
        });
      } catch (e) {
        report.simulation.push({
          mode,
          error: e.message,
          code: e.code ?? null,
          conclusion: "No successful full-layout execution is established.",
        });
      }
    } finally {
      destroy(owner);
    }
  }
} catch (e) {
  report.error = e.message;
}
if (process.env.REPORT_PATH)
  await writeFile(
    process.env.REPORT_PATH,
    JSON.stringify(report, null, 2) + "\n",
  );
console.log(JSON.stringify(report, null, 2));
