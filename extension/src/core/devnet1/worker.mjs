import * as wallet from "./wallet.mjs";
let owner = null,
  outputs = [],
  signatures = 0,
  prepared = null;
// Serialize messages: an async restore must never race a create, clear or sign.
let pending = Promise.resolve();
self.onmessage = ({ data }) => {
  pending = pending.then(() => run(data));
};
async function run({ id, action, args = {} }) {
  try {
    let result;
    if (action === "create") {
      const next = await wallet.identity();
      wallet.destroy(owner);
      owner = next;
      outputs = [];
      signatures = 0;
      prepared = null;
      result = wallet.publicIdentity(owner);
    } else if (action === "clear") {
      wallet.destroy(owner);
      owner = null;
      outputs = [];
      signatures = 0;
      prepared = null;
      result = true;
    } else if (action === "generate") {
      if (outputs.length >= 100) throw Error("Session output limit reached");
      result = wallet.generateOutput(args.meta || owner?.meta);
      // Sender-side envelopes for someone else must never poison the owner's
      // recovery bundle: only outputs rediscovered by this owner belong in it.
      if (owner && wallet.scanOutput(owner, result.envelope))
        outputs.push(result.envelope);
      prepared = null;
    } else if (action === "scan") {
      if (!owner) throw Error("Load a devnet-1 identity first");
      result = wallet.scanOutput(owner, args.envelope);
      if (result && !outputs.some((e) => e.stealthAddress === result.address)) {
        if (outputs.length >= 100) throw Error("Session output limit reached");
        outputs.push(result.envelope);
      }
    } else if (action === "backup") {
      if (!owner) throw Error("Load a devnet-1 identity first");
      result = await wallet.backup(owner, outputs, signatures, args.password);
    } else if (action === "restore") {
      const next = await wallet.restore(args.envelope, args.password);
      wallet.destroy(owner);
      owner = next.owner;
      outputs = next.outputs.map((o) => o.envelope);
      signatures = next.signatures;
      prepared = null;
      result = {
        identity: wallet.publicIdentity(owner),
        outputs: next.outputs,
      };
    } else if (action === "prepare") {
      if (!owner) throw Error("Load a devnet-1 identity first");
      prepared = null;
      if (signatures >= 99)
        throw Error(
          "Session signing limit reached; use a fresh devnet-1 identity",
        );
      signatures++;
      prepared = await wallet.prepare(owner, args.envelope, args.options);
      const { raw, ...publicResult } = prepared;
      result = publicResult;
    } else if (action === "signed") {
      if (!prepared || args.hash !== prepared.hash)
        throw Error("Prepared spend unavailable");
      result = { raw: prepared.raw, hash: prepared.hash };
      prepared = null;
    } else if (action === "invalidate") {
      prepared = null;
      result = true;
    } else throw Error("Unknown devnet-1 wallet action");
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({
      id,
      error: error.message || "Devnet-1 wallet operation failed",
    });
  }
}
