import {
  CHAIN_HEX,
  CHAIN_ID,
  RPC_URL,
  REVIEW_MS,
  AUTO_LOCK_CHOICES,
  autoLockMinutes,
} from "./config.mjs";
import { nextUnlockState, waitMessage } from "./session.mjs";
import {
  isWalletPage,
  pageOrigin,
  fail,
  READ_METHODS,
  validateRead,
} from "./policy.mjs";
import { rpcClient } from "./core/network.mjs";
import { validRecord as validPasskey } from "./passkey.mjs";
const rpc = rpcClient(RPC_URL),
  pending = new Map();
let creating,
  setupBusy = false;
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
const safeError = (e) => ({
  message: String(e.message || "Request failed").slice(0, 600),
  code: Number.isInteger(e.code) ? e.code : -32603,
});
async function exists() {
  return chrome.offscreen.hasDocument();
}
async function host(action, args = [], touch = false) {
  if (!(await exists())) {
    if (!creating)
      creating = chrome.offscreen
        .createDocument({
          url: "offscreen.html",
          reasons: ["WORKERS"],
          justification:
            "Keep wallet signing keys in an isolated worker while the wallet is unlocked.",
        })
        .finally(() => {
          creating = null;
        });
    await creating;
  }
  const r = await chrome.runtime.sendMessage({
    target: "vault-host",
    action,
    args,
    touch,
  });
  if (!r?.ok)
    throw Object.assign(
      Error(r?.error?.message || "Wallet worker unavailable"),
      { code: r?.error?.code },
    );
  if (["create", "unlock"].includes(action))
    await chrome.runtime.sendMessage({
      target: "vault-host",
      action: "autoLock",
      args: [await lockMinutes()],
    });
  return r.result;
}
async function lockMinutes() {
  const { autoLockMinutes: m } =
    await chrome.storage.local.get("autoLockMinutes");
  return autoLockMinutes(m);
}
function ownHost(s) {
  return (
    s.id === chrome.runtime.id &&
    s.url === chrome.runtime.getURL("offscreen.html")
  );
}
async function state() {
  const {
    vault,
    permissions = {},
    passkey,
  } = await chrome.storage.local.get(["vault", "permissions", "passkey"]);
  const h = (await exists()) ? await host("status") : { open: false };
  return {
    vaultExists: !!vault,
    locked: !h.open,
    deadline: h.deadline ?? 0,
    autoLockMinutes: await lockMinutes(),
    ...(h.open ? { wallet: await host("summary") } : {}),
    permissions: Object.keys(permissions),
    passkey: validPasskey(passkey) ? { createdAt: passkey.createdAt } : null,
  };
}
async function notify() {
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id)
      chrome.tabs
        .sendMessage(tab.id, {
          target: "ghost-events",
          event: "refreshAccounts",
        })
        .catch(() => {});
  }
}
// Lock as soon as the operating system reports a locked screen. Most systems
// also report "locked" before sleeping.
chrome.idle?.onStateChanged.addListener((s) => {
  if (s === "locked") lock().catch(() => {});
});
// Every place that checks the wallet password shares one attempt counter.
async function passwordGuard(run) {
  const { unlockGuard } = await chrome.storage.local.get("unlockGuard");
  const wait = (unlockGuard?.blockedUntil ?? 0) - Date.now();
  if (wait > 0) fail(waitMessage(wait), 4001);
  try {
    const result = await run();
    await chrome.storage.local.set({
      unlockGuard: nextUnlockState(unlockGuard, true, Date.now()),
    });
    return result;
  } catch (e) {
    if (/could not be unlocked/.test(e.message))
      await chrome.storage.local.set({
        unlockGuard: nextUnlockState(unlockGuard, false, Date.now()),
      });
    throw e;
  }
}
const guardedUnlock = (vault, password) =>
  passwordGuard(() => host("unlock", [vault, password], true));
async function lock() {
  // Terminating the document also terminates an in-flight proof worker. Do not
  // wait behind its operation queue while the user is trying to lock the vault.
  if (await exists()) await chrome.offscreen.closeDocument();
  for (const [id, p] of pending) {
    pending.delete(id);
    clearTimeout(p.timer);
    p.reject(Object.assign(Error("Wallet locked"), { code: 4001 }));
  }
  await notify();
  if (await exists()) await chrome.offscreen.closeDocument();
  return true;
}
function encrypted(v) {
  if (
    !v ||
    v.schema !== "ghost/encrypted-research-backup/v1" ||
    v.cipher !== "AES-256-GCM" ||
    v.kdf !== "PBKDF2-SHA256" ||
    ![600000, 260000].includes(v.iterations) ||
    !/^0x[0-9a-f]{32}$/i.test(v.salt) ||
    !/^0x[0-9a-f]{24}$/i.test(v.iv) ||
    !/^0x(?:[0-9a-f]{2}){16,600000}$/i.test(v.ciphertext) ||
    Object.keys(v).some(
      (k) =>
        ![
          "schema",
          "cipher",
          "kdf",
          "iterations",
          "salt",
          "iv",
          "ciphertext",
        ].includes(k),
    )
  )
    fail("Invalid encrypted backup");
  return v;
}
async function permission(origin) {
  const s = await state();
  const { permissions = {} } = await chrome.storage.local.get("permissions");
  if (s.locked || permissions[origin] !== s.wallet.address)
    fail("Connect and unlock GHOST first", 4100);
  return s.wallet.address;
}
async function queue(origin, review, connect = false) {
  if (
    pending.size >= 8 ||
    [...pending.values()].some((p) => p.origin === origin)
  )
    fail("A request from this website is already awaiting approval", -32002);
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const p = { origin, review, connect, resolve, reject };
    pending.set(id, p);
    p.timer = setTimeout(() => finish(id, false).catch(() => {}), REVIEW_MS);
    chrome.tabs
      .create({
        url: chrome.runtime.getURL("wallet.html") + "?approval=" + id,
        active: true,
      })
      .then((t) => {
        p.tab = t.id;
      })
      .catch(() => finish(id, false).catch(() => {}));
  });
}
async function finish(id, approved) {
  const p = pending.get(id);
  if (!p) fail("This website request expired", 4001);
  pending.delete(id);
  clearTimeout(p.timer);
  try {
    if (!approved) {
      if (p.review) await host("cancel", [p.review.id]);
      throw Object.assign(Error("User rejected the request"), { code: 4001 });
    }
    let result;
    if (p.connect) {
      const s = await state();
      if (s.locked) fail("Unlock GHOST first", 4100);
      const { permissions = {} } =
        await chrome.storage.local.get("permissions");
      permissions[p.origin] = s.wallet.address;
      await chrome.storage.local.set({ permissions });
      await notify();
      result = [s.wallet.address];
    } else {
      await permission(p.origin);
      result = await host("approve", [p.review.id], true);
    }
    p.resolve(result);
    return result;
  } catch (e) {
    p.reject(e);
    throw e;
  }
}
chrome.tabs.onRemoved.addListener((tab) => {
  for (const [id, p] of pending)
    if (p.tab === tab) finish(id, false).catch(() => {});
});
async function ui(m) {
  const a = m.action,
    args = m.args ?? [];
  if (a === "status") return state();
  if (a === "lock") return lock();
  if (a === "setAutoLock") {
    const m = args[0];
    if (!AUTO_LOCK_CHOICES.includes(m)) fail("Unsupported auto-lock time");
    await chrome.storage.local.set({ autoLockMinutes: m });
    if (await exists()) await host("autoLock", [m]);
    return m;
  }
  if (a === "create") {
    if (setupBusy) fail("Wallet setup is already in progress", -32002);
    setupBusy = true;
    try {
      if ((await state()).vaultExists)
        fail("A wallet already exists. Export a backup before resetting it.");
      return await host("create", args, true);
    } finally {
      setupBusy = false;
    }
  }
  if (a === "unlock") {
    const { vault } = await chrome.storage.local.get("vault");
    if (!vault) fail("Create or restore a wallet first");
    const result = await guardedUnlock(vault, args[0]);
    await notify();
    return result;
  }
  if (a === "backup") {
    const { vault } = await chrome.storage.local.get("vault");
    if (!vault) fail("No wallet backup");
    return vault;
  }
  if (a === "restore") {
    if (setupBusy) fail("Wallet setup is already in progress", -32002);
    setupBusy = true;
    try {
      if ((await state()).vaultExists)
        fail(
          "Export the existing wallet and reset it before restoring another.",
        );
      const [vault, password] = args;
      encrypted(vault);
      await chrome.storage.local.remove("passkey");
      const result = await host("unlock", [vault, password], true);
      try {
        // An upgraded backup was already re-sealed and stored by the vault.
        if (!result?.kdfUpgraded) await chrome.storage.local.set({ vault });
      } catch (e) {
        await lock();
        throw e;
      }
      return result;
    } finally {
      setupBusy = false;
    }
  }
  if (a === "passkeyRecord") {
    const { passkey } = await chrome.storage.local.get("passkey");
    if (!validPasskey(passkey)) fail("Passkey unlock is not set up");
    return passkey;
  }
  if (a === "passkeyCheck") {
    const { vault } = await chrome.storage.local.get("vault");
    if (!vault || (await state()).locked) fail("Unlock GHOST first");
    return passwordGuard(() => host("verifyPassword", [args[0], vault], true));
  }
  if (a === "passkeyEnroll") {
    const [password, record] = args;
    if (!validPasskey(record)) fail("Invalid passkey unlock data");
    const { vault } = await chrome.storage.local.get("vault");
    if (!vault || (await state()).locked) fail("Unlock GHOST first");
    await passwordGuard(() => host("verifyPassword", [password, vault], true));
    await chrome.storage.local.set({ passkey: record });
    return { createdAt: record.createdAt };
  }
  if (a === "passkeyRemove") {
    await chrome.storage.local.remove("passkey");
    return true;
  }
  if (a === "reveal") {
    const { vault } = await chrome.storage.local.get("vault");
    return passwordGuard(() => host("reveal", [args[0], vault], true));
  }
  if (a === "reset") {
    const { vault } = await chrome.storage.local.get("vault");
    if (vault) {
      await guardedUnlock(vault, args[0]);
      await lock();
    }
    await chrome.storage.local.remove(["vault", "permissions", "passkey"]);
    return true;
  }
  if (a === "revoke") {
    const { permissions = {} } = await chrome.storage.local.get("permissions");
    delete permissions[args[0]];
    await chrome.storage.local.set({ permissions });
    await notify();
    return true;
  }
  if (a === "getApproval") {
    const p = pending.get(args[0]);
    if (!p) fail("This website request expired", 4001);
    return { origin: p.origin, connect: p.connect, review: p.review };
  }
  if (a === "finish") return finish(args[0], args[1] === true);
  if (
    [
      "summary",
      "generate",
      "importEnvelope",
      "setLabel",
      "scan",
      "balances",
      "prepareFunding",
      "prepareStealth",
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
    ].includes(a)
  )
    return host(a, args, a !== "summary");
  fail("Unsupported wallet action", 4200);
}
async function provider(m, s) {
  const origin = pageOrigin(s),
    method = m.method,
    params = m.params ?? [];
  if (
    typeof method !== "string" ||
    !Array.isArray(params) ||
    JSON.stringify(params).length > 40000
  )
    fail("Malformed request");
  if (method === "eth_chainId") return CHAIN_HEX;
  if (method === "net_version") return String(CHAIN_ID);
  if (method === "eth_accounts") {
    try {
      return [await permission(origin)];
    } catch {
      return [];
    }
  }
  if (method === "eth_requestAccounts") {
    try {
      return [await permission(origin)];
    } catch {
      return queue(origin, null, true);
    }
  }
  if (method === "wallet_getPermissions") {
    try {
      await permission(origin);
      return [{ parentCapability: "eth_accounts" }];
    } catch {
      return [];
    }
  }
  if (method === "wallet_revokePermissions") {
    await ui({ action: "revoke", args: [origin] });
    return null;
  }
  await permission(origin);
  if (method === "wallet_switchEthereumChain") {
    if (params.length !== 1 || params[0]?.chainId !== CHAIN_HEX)
      fail("GHOST supports Hegota only", 4902);
    return null;
  }
  if (method === "eth_sendTransaction") {
    if (params.length !== 1) fail("One transaction required");
    return queue(origin, await host("prepareFunding", [params[0], origin]));
  }
  if (["personal_sign", "eth_signTypedData_v4"].includes(method))
    return queue(
      origin,
      await host("prepareMessage", [method, params, origin]),
    );
  if (READ_METHODS.has(method))
    return rpc(method, validateRead(method, params));
  fail("Method is not supported", 4200);
}
chrome.runtime.onMessage.addListener((m, s, reply) => {
  let work;
  if (m?.target === "storage" && ownHost(s))
    work = Promise.resolve().then(() =>
      chrome.storage.local.set({ vault: encrypted(m.envelope) }),
    );
  else if (m?.target === "host-event" && ownHost(s)) work = notify();
  else if (m?.target === "ui" && isWalletPage(s, chrome.runtime)) work = ui(m);
  else if (m?.target === "provider") work = provider(m, s);
  else return;
  Promise.resolve(work).then(
    (result) => reply({ ok: true, result }),
    (e) => reply({ ok: false, error: safeError(e) }),
  );
  return true;
});
