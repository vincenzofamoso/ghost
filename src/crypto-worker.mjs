import {
  identity,
  publicIdentity,
  generateOutput,
  scanOutput,
  signPlan,
  destroy,
} from "./stealth.mjs";
import { seal, unseal } from "./vault.mjs";
import { bytesToHex, hexToBytes } from "viem";
import { ACCOUNT_VERSION } from "./account.mjs";
import { makePlan, planSummary } from "./frames.mjs";
import { GHOST_PROFILE, backupProfile, REFERENCE_PROFILE } from "./interop-profiles.mjs";
let owner = null,
  outputs = [],
  signatures = 0,
  prepared = null;
self.onmessage = async ({ data: { id, action, args = {} } }) => {
  try {
    let result;
    if (action === "interop") {
      // Offline fixture checks use their own explicit profile and disposable
      // inputs. They cannot select or replace this worker's wallet identity.
      if (args.profile !== REFERENCE_PROFILE) throw Error("Unknown interoperability profile");
      const adapter = await import("./interop.mjs");
      if (args.operation === "derivation") result = await adapter.checkDerivationCase(args.case);
      else if (args.operation === "frames") result = adapter.checkFrameCase(args.case);
      else if (args.operation === "receipt") result = await adapter.verifyInteropReceipt(args.record, args.expect, args.runtime);
      else throw Error("Unknown interoperability operation");
    } else if (action === "create") {
      const next = await identity(undefined, args.mode);
      destroy(owner);
      owner = next;
      outputs = [];
      prepared = null;
      signatures = 0;
      result = publicIdentity(owner);
    } else if (action === "clear") {
      destroy(owner);
      owner = null;
      outputs = [];
      prepared = null;
      result = true;
    } else if (action === "generate") {
      if (outputs.length >= 100)
        throw Error("Session output limit reached.");
      const output = generateOutput(args.meta || owner?.meta);
      outputs.push(output.envelope);
      result = output;
    } else if (action === "scan") {
      if (!owner) throw Error("Create or restore an identity first.");
      result = scanOutput(owner, args.envelope);
      if (
        result &&
        !outputs.some(
          (x) =>
            x.stealthAddress.toLowerCase() === result.address.toLowerCase(),
        )
      )
        outputs.push(result.envelope);
    } else if (action === "backup") {
      if (!owner) throw Error("No identity to back up.");
      result = await seal(
        {
          schema: "ghost/research-identity/v1",
          accountVersion: ACCOUNT_VERSION,
          profile: GHOST_PROFILE,
          seed: bytesToHex(owner.seed),
          mode: owner.mode,
          outputs,
          signatures,
        },
        args.password,
      );
    } else if (action === "restore") {
      const v = await unseal(args.envelope, args.password);
      backupProfile(v);
      if (
        v.schema !== "ghost/research-identity/v1" ||
        !/^0x[0-9a-f]{64}$/i.test(v.seed) ||
        !Array.isArray(v.outputs) ||
        v.outputs.length > 100 ||
        !Number.isSafeInteger(v.signatures) ||
        v.signatures < 0 ||
        v.signatures >= 100
      )
        throw Error("Invalid identity in backup.");
      if (v.accountVersion !== ACCOUNT_VERSION)
        throw Error("Backup account version is unsupported. Keep the original backup; older outputs must not be rederived with new bytecode.");
      const seed = hexToBytes(v.seed);
      let next;
      try {
        next = await identity(seed, v.mode);
      } finally {
        seed.fill(0);
        v.seed = "";
      }
      const found = v.outputs.map((e) => scanOutput(next, e));
      if (found.some((o) => !o)) {
        destroy(next);
        throw Error("Backup contains an incompatible output. Original identity was preserved.");
      }
      destroy(owner);
      owner = next;
      outputs = found.map((x) => x.envelope);
      signatures = v.signatures;
      prepared = null;
      result = { identity: publicIdentity(owner), outputs: found };
    } else if (action === "prepare") {
      if (!owner)
        throw Error("Create or restore the recipient identity first.");
      if (signatures >= 100)
        throw Error(
          "GHOST session signing limit reached. Use a fresh identity.",
        );
      const output = scanOutput(owner, args.envelope);
      if (!output)
        throw Error("The selected output does not belong to this identity.");
      const tx = makePlan(output, args.options);
      signatures++;
      prepared = await signPlan(owner, output, tx);
      result = {
        summary: planSummary(tx),
        hash: prepared.hash,
        tx: prepared.tx,
        localVerified: prepared.localVerified,
        signatureBytes: prepared.signatureBytes,
      };
    } else if (action === "signed") {
      if (!prepared || args.hash !== prepared.hash)
        throw Error("Prepared spend is no longer available.");
      result = { raw: prepared.raw, hash: prepared.hash };
      prepared = null;
    } else if (action === "invalidate") {
      prepared = null;
      result = true;
    } else throw Error("Unknown cryptographic operation.");
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({
      id,
      error: error.message || "Cryptographic operation failed.",
    });
  }
};
