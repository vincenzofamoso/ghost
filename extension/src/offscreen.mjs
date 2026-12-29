import { AUTO_LOCK_MS, autoLockMs } from "./config.mjs";
import { IdleLock } from "./idle.mjs";
const worker = new Worker(new URL("./signer-worker.mjs", import.meta.url), {
  type: "module",
});
let seq = 0,
  open = false;
const pending = new Map();
function request(action, args = []) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, action, args });
  });
}
const idle = new IdleLock(async () => {
  open = false;
  await request("lock");
  chrome.runtime
    .sendMessage({ target: "host-event", event: "locked" })
    .catch(() => {});
}, AUTO_LOCK_MS);
worker.onmessage = async ({ data }) => {
  if (data.persist) {
    try {
      const r = await chrome.runtime.sendMessage({
        target: "storage",
        envelope: data.envelope,
      });
      if (!r?.ok) throw Error("Encrypted storage failed");
      worker.postMessage({ saved: true, id: data.id });
    } catch {
      worker.postMessage({
        saved: true,
        id: data.id,
        error: "Encrypted storage failed",
      });
    }
    return;
  }
  const p = pending.get(data.id);
  if (!p) return;
  pending.delete(data.id);
  if (data.error)
    p.reject(
      Object.assign(Error(data.error.message), { code: data.error.code }),
    );
  else p.resolve(data.result);
};
worker.onerror = () => {
  open = false;
  idle.stop();
  for (const p of pending.values())
    p.reject(Error("Wallet worker stopped; unlock again"));
  pending.clear();
  chrome.runtime
    .sendMessage({ target: "host-event", event: "locked" })
    .catch(() => {});
};
chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (m?.target !== "vault-host") return;
  if (
    s.id !== chrome.runtime.id ||
    s.tab ||
    (s.url && s.url !== chrome.runtime.getURL("background.js"))
  )
    return;
  if (open && Date.now() >= idle.deadline) {
    open = false;
    idle.stop();
    request("lock").catch(() => {});
  }
  if (m.action === "autoLock") {
    idle.ms = autoLockMs(m.args?.[0]);
    if (open) idle.touch();
    reply({ ok: true, result: idle.ms });
    return;
  }
  if (m.action === "status") {
    reply({ ok: true, result: { open, deadline: idle.deadline || 0 } });
    return;
  }
  const allowed = [
    "create",
    "unlock",
    "lock",
    "summary",
    "reveal",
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
  ];
  if (!allowed.includes(m.action)) {
    reply({ ok: false, error: { message: "Unsupported wallet action" } });
    return;
  }
  if (m.touch && open) idle.touch();
  request(m.action, m.args ?? [])
    .then((result) => {
      if (["create", "unlock"].includes(m.action)) {
        open = true;
        idle.touch();
      }
      if (m.action === "lock") {
        open = false;
        idle.stop();
      }
      reply({ ok: true, result });
    })
    .catch((e) =>
      reply({ ok: false, error: { message: e.message, code: e.code } }),
    );
  return true;
});
