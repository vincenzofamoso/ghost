import { VaultEngine } from "./vault-engine.mjs";
let sequence = 0;
const saves = new Map();
const engine = new VaultEngine({
  persist: (envelope) =>
    new Promise((resolve, reject) => {
      const id = "save-" + ++sequence;
      saves.set(id, { resolve, reject });
      self.postMessage({ persist: true, id, envelope });
    }),
});
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  // Stop an in-flight RAILGUN proof before it can proceed to submission. The
  // ordinary lock operation still runs through the serialized vault queue.
  if (data.action === "lock") engine.railgunController.close().catch(() => {});
  if (data.saved) {
    const p = saves.get(data.id);
    if (p) {
      saves.delete(data.id);
      data.error ? p.reject(Error(data.error)) : p.resolve();
    }
    return;
  }
  queue = queue.then(async () => {
    try {
      const { id, action, args = [] } = data;
      if (
        ![
          "create",
          "unlock",
          "lock",
          "summary",
          "reveal",
          "verifyPassword",
          "generate",
          "importEnvelope",
          "setLabel",
          "scan",
          "balances",
          "prepareFunding",
          "prepareStealth",
          "prepareMessage",
          "cancel",
          "approve",
          "reconcile",
          "railgunStatus",
          "railgunConnect",
          "railgunSync",
          "railgunPrepare",
          "railgunApprove",
          "railgunCancel",
          "railgunReconcile",
        ].includes(action)
      )
        throw Error("Unknown vault operation");
      const result = await engine[action](...args);
      self.postMessage({ id, result });
    } catch (e) {
      self.postMessage({
        id: data.id,
        error: {
          message: String(e.message).slice(0, 500),
          code: e.code ?? -32000,
        },
      });
    }
  });
};
