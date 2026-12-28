import { readFile } from "node:fs/promises";
import { CHAIN_ID } from "../src/config.mjs";
import {
  RAILGUN_DEPLOYMENTS,
  railgunAvailability,
  requireRailgunProfile,
  verifyRailgunDeployment,
} from "../src/railgun-policy.mjs";
import { assertSDKProfile } from "../src/railgun-sdk-policy.mjs";
const value = (flag) => {
  const i = process.argv.indexOf(flag);
  return i < 0 ? null : process.argv[i + 1];
};
try {
  const chain = Number(value("--chain") ?? CHAIN_ID);
  if (!Number.isSafeInteger(chain) || chain < 1)
    throw Error("Invalid chain ID");
  const file = value("--manifest");
  const deployments = file
    ? JSON.parse(await readFile(file, "utf8"))
    : RAILGUN_DEPLOYMENTS;
  if (!Array.isArray(deployments))
    throw Error("Manifest must be a JSON array of deployment profiles");
  const state = railgunAvailability(chain, deployments);
  if (!state.enabled) {
    console.log(
      JSON.stringify({ ...state, ready: false, blockchainWrites: 0 }, null, 2),
    );
    process.exitCode = 2;
  } else {
    const p = requireRailgunProfile(chain, deployments);
    assertSDKProfile(p);
    let id = 0;
    const rpc = async (method, params = []) => {
      const response = await fetch(p.rpcUrls[0], {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Error("RPC unavailable");
      const data = await response.json();
      if (data.error || !Object.hasOwn(data, "result"))
        throw Error("RPC validation failed");
      return data.result;
    };
    await verifyRailgunDeployment(p, rpc);
    const ready = chain === CHAIN_ID;
    console.log(
      JSON.stringify(
        {
          chainId: chain,
          network: p.networkName,
          deploymentVerified: true,
          walletNetworkMatches: ready,
          ready,
          blockchainWrites: 0,
        },
        null,
        2,
      ),
    );
    if (!ready) process.exitCode = 2;
  }
} catch (e) {
  console.error("RAILGUN readiness check:", e.message);
  process.exitCode = 1;
}
