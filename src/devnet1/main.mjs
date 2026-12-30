import { parseEther, formatEther } from "viem";
import { CHAIN_ID, PROFILE, FAUCET, EXPLORER } from "./profile.mjs";
import { client, state, preflight, broadcast, inspect } from "./network.mjs";
const $ = (s) => document.querySelector(s),
  rpc = client();
const worker = new Worker(new URL("./worker.mjs", import.meta.url), {
  type: "module",
});
let nextId = 0,
  busy = false,
  owner = null,
  outputs = [],
  generated = null,
  prepared = null,
  backedUp = false,
  attempt = null;
const waiters = new Map();
function call(action, args = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      waiters.delete(id);
      reject(
        Error(
          "Wallet worker timed out; clear the session and restore your backup",
        ),
      );
    }, 60000);
    waiters.set(id, { resolve, reject, timer });
    worker.postMessage({ id, action, args });
  });
}
worker.onmessage = ({ data }) => {
  const p = waiters.get(data.id);
  if (!p) return;
  clearTimeout(p.timer);
  waiters.delete(data.id);
  data.error ? p.reject(Error(data.error)) : p.resolve(data.result);
};
worker.onerror = () => {
  for (const p of waiters.values()) {
    clearTimeout(p.timer);
    p.reject(
      Error("Wallet worker unavailable. Reload and restore your backup."),
    );
  }
  waiters.clear();
  prepared = null;
  render();
};
const say = (t) => {
  $("#status").textContent = t;
};
function download(name, data) {
  const u = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
function render() {
  for (const b of document.querySelectorAll("button,input,textarea,select"))
    b.disabled = busy;
  for (const id of ["backup", "own", "clear"])
    $("#" + id).disabled = busy || !owner;
  $("#envelope-download").disabled = busy || !generated;
  $("#prepare").disabled = busy || !owner || !outputs.length || !backedUp;
  $("#send").disabled =
    busy ||
    !prepared ||
    !prepared.preflight ||
    !backedUp ||
    !$("#consent").checked ||
    Date.now() > prepared.expires;
  $("#inspect").disabled = busy || !attempt;
  $("#fingerprint").textContent = owner
    ? "Identity fingerprint: " + owner.fingerprint
    : "No identity loaded";
  $("#meta").value = owner?.meta || "";
  $("#backup-state").textContent = backedUp
    ? "Encrypted backup exported. Keep the file and passphrase safe."
    : "Export an encrypted backup before funding; export again after generating an output or signing.";
}
async function run(fn) {
  if (busy) return;
  busy = true;
  render();
  try {
    await fn();
  } catch (e) {
    say(e.message || "Wallet operation failed");
  } finally {
    busy = false;
    render();
  }
}
function invalidate() {
  prepared = null;
  $("#consent").checked = false;
  $("#review").textContent =
    "Payment review cleared. Prepare again before submitting.";
  call("invalidate").catch(() => {});
  render();
}
function list() {
  const select = $("#outputs"),
    selected = select.value;
  select.replaceChildren();
  for (const o of outputs) {
    const n = document.createElement("option");
    n.value = o.address;
    n.textContent = o.address;
    select.append(n);
  }
  if (outputs.some((o) => o.address === selected)) select.value = selected;
}
function remember(o) {
  if (!outputs.some((x) => x.address === o.address)) outputs.push(o);
  list();
  backedUp = false;
}
function selected() {
  const o = outputs.find((o) => o.address === $("#outputs").value);
  if (!o) throw Error("Discover an output owned by this identity first");
  return o;
}
function showAttempt() {
  const node = $("#attempt");
  node.replaceChildren();
  if (!attempt) {
    node.textContent = "No submitted payment recorded.";
    return;
  }
  const link = document.createElement("a");
  link.href = EXPLORER + "/tx/" + attempt.hash;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = attempt.hash;
  node.append(link);
}
try {
  const saved = JSON.parse(localStorage.getItem("ghost.devnet-1.attempt"));
  if (
    saved?.profile === PROFILE &&
    saved?.tx?.chainId === CHAIN_ID &&
    /^0x[0-9a-f]{64}$/i.test(saved.hash)
  )
    attempt = saved;
} catch {}
$("#faucet").href = FAUCET;
$("#create").onclick = () =>
  run(async () => {
    if (
      owner &&
      !confirm("Replace this identity? Save its encrypted backup first.")
    )
      return;
    const next = await call("create");
    owner = next;
    outputs = [];
    generated = null;
    prepared = null;
    backedUp = false;
    list();
    $("#recipient").value = owner.meta;
    say("Devnet-1 identity created locally. Export a backup before funding.");
  });
$("#clear").onclick = () =>
  run(async () => {
    if (
      !confirm(
        "Clear session keys? Only your encrypted backup can recover them.",
      )
    )
      return;
    await call("clear");
    owner = null;
    outputs = [];
    prepared = null;
    generated = null;
    backedUp = false;
    list();
    $("#recipient").value = "";
    say("Session keys cleared.");
  });
$("#own").onclick = () => {
  $("#recipient").value = owner.meta;
};
$("#generate").onclick = () =>
  run(async () => {
    invalidate();
    generated = await call("generate", { meta: $("#recipient").value.trim() });
    backedUp = false;
    $("#receiving").textContent = generated.address;
    $("#envelope").value = JSON.stringify(generated.envelope);
    if (owner) {
      const found = await call("scan", { envelope: generated.envelope });
      if (found) remember(found);
    }
    say(
      "Address generated. Save the discovery envelope and an updated backup before funding.",
    );
  });
$("#envelope-download").onclick = () =>
  download("ghost-devnet-1-discovery.json", generated.envelope);
$("#scan").onclick = () =>
  run(async () => {
    invalidate();
    const text = $("#envelope").value;
    if (text.length > 20000) throw Error("Discovery envelope too large");
    const found = await call("scan", { envelope: JSON.parse(text) });
    if (!found) throw Error("Envelope does not match this devnet-1 identity");
    remember(found);
    say("Output discovered. Refresh its balance and export an updated backup.");
  });
$("#backup").onclick = () =>
  run(async () => {
    try {
      const v = await call("backup", { password: $("#password").value });
      download("ghost-devnet-1-encrypted-backup.ghost", v);
      backedUp = true;
      say("Backup download started. Verify that you saved the file.");
    } finally {
      $("#password").value = "";
    }
  });
$("#restore").onchange = () =>
  run(async () => {
    const file = $("#restore").files[0];
    if (!file || file.size > 1000000)
      throw Error("Choose an encrypted backup smaller than 1 MB");
    if (owner && !confirm("Replace the open identity? Keep its backup first."))
      return;
    try {
      const next = await call("restore", {
        envelope: JSON.parse(await file.text()),
        password: $("#password").value,
      });
      owner = next.identity;
      outputs = next.outputs;
      prepared = null;
      generated = null;
      backedUp = true;
      list();
      $("#recipient").value = owner.meta;
      say("Devnet-1 identity and original receiving addresses restored.");
    } finally {
      $("#password").value = "";
      $("#restore").value = "";
    }
  });
$("#refresh").onclick = () =>
  run(async () => {
    const s = await state(rpc, selected());
    $("#balance").textContent =
      formatEther(s.balance) +
      " test ETH · " +
      (s.deployed ? "account deployed" : "first spend will deploy the account");
    say("Balance checked against devnet-1 and its pinned genesis.");
  });
for (const id of ["destination", "amount", "outputs"])
  $("#" + id).addEventListener("input", invalidate);
$("#consent").onchange = render;
$("#prepare").onclick = () =>
  run(async () => {
    invalidate();
    const output = selected(),
      s = await state(rpc, output),
      amount = parseEther($("#amount").value.trim()),
      destination = $("#destination").value.trim();
    const maxFee = 2000000000000000n;
    if (s.balance < amount + maxFee)
      throw Error(
        "Insufficient test ETH for the amount plus the 0.002 test ETH maximum fee budget",
      );
    backedUp = false;
    const p = await call("prepare", {
      envelope: output.envelope,
      options: {
        destination,
        amount,
        nonce: s.nonce,
        maxFee,
        deployed: s.deployed,
      },
    });
    const checked = await preflight(rpc, p.tx);
    prepared = { ...p, preflight: checked, expires: Date.now() + 120000 };
    $("#review").textContent =
      "Send " +
      formatEther(amount) +
      " test ETH to " +
      destination +
      " on devnet-1. Maximum fee budget: 0.002 test ETH. " +
      p.tx.frames.length +
      " frames. Estimated gas: " +
      BigInt(checked.gasEstimate) +
      ". Hash: " +
      p.hash +
      ". Review expires in two minutes.";
    say(
      "Local signature and RPC preflight passed. Export an updated encrypted backup, then confirm the payment.",
    );
  });
$("#send").onclick = () =>
  run(async () => {
    const p = prepared;
    if (!p || !backedUp || !$("#consent").checked || Date.now() > p.expires)
      throw Error("Payment review expired or backup/confirmation missing");
    // Clear the review before any asynchronous check; no duplicate submit path.
    prepared = null;
    $("#consent").checked = false;
    const s = await state(rpc, p.output);
    if (
      s.nonce !== BigInt(p.tx.nonce) ||
      s.balance <
        BigInt(p.tx.maxFee) + BigInt("0x" + p.tx.frames.at(-1).data.slice(42))
    )
      throw Error("Nonce or balance changed. Prepare a fresh payment.");
    await preflight(rpc, p.tx);
    const signed = await call("signed", { hash: p.hash });
    attempt = { profile: PROFILE, hash: p.hash, tx: p.tx, output: p.output };
    const record = JSON.stringify(attempt, (_, v) =>
      typeof v === "bigint" ? String(v) : v,
    );
    // Persist the expected hash before submission; failure must not invite a retry.
    localStorage.setItem("ghost.devnet-1.attempt", record);
    showAttempt();
    try {
      const hash = await broadcast(rpc, signed);
      if (hash.toLowerCase() !== p.hash.toLowerCase())
        throw Error(
          "RPC returned a different hash; reconcile before any further payment",
        );
      say(
        "Submitted once. Check the payment receipt; a returned hash is not inclusion.",
      );
    } catch (e) {
      say(
        "Submission outcome requires reconciliation: " +
          e.message +
          ". Check the saved hash before preparing another spend.",
      );
    }
  });
$("#inspect").onclick = () =>
  run(async () => {
    const r = await inspect(rpc, attempt);
    $("#result").textContent = r.text;
    say(r.paymentVerified ? "Devnet-1 payment verified." : r.text);
  });
setInterval(() => {
  if (prepared && Date.now() > prepared.expires) invalidate();
}, 1000);
showAttempt();
render();
