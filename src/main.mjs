import {
  parseEther,
  formatEther,
  getAddress,
  isAddress,
  toHex,
  encodeFunctionData,
  parseAbi,
  decodeEventLog,
  keccak256,
} from "viem";
import {
  rpcClient,
  assertDevnet,
  outputState,
  preflight,
  sendFunding,
  broadcast,
  inspectSpend,
  RPC,
  EXPLORER,
  ANNOUNCER,
  CHAIN_HEX,
} from "./network.mjs";
import { DEVNET_ID } from "./frames.mjs";
import { EXPERIMENTAL_SCHEME } from "./stealth.mjs";
import { FACTORY, FACTORY_CODE_HASH, ACCOUNT_VERSION } from "./account.mjs";
import { metaFingerprint, paymentLink, parsePaymentHash } from "./paylink.mjs";
const $ = (q) => document.querySelector(q),
  rpc = rpcClient(),
  worker = new Worker(new URL("./crypto-worker.mjs", import.meta.url), {
    type: "module",
  }),
  pending = new Map();
let sequence = 0;
let identity = null,
  outputs = [],
  selected = null,
  provider = null,
  account = null,
  backedUp = false,
  busy = false,
  plan = null,
  attempt = null,
  revision = 0,
  fundHash = null,
  fundOutput = null,
  fundUnknown = false;
const saved = new Set();
const short = (a) => a.slice(0, 8) + "…" + a.slice(-6),
  json = (v) =>
    JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x), 2);
const say = (text) => ($("#status").textContent = String(text).slice(0, 450));
function cryptoCall(action, args = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, action, args });
  });
}
worker.onmessage = ({ data }) => {
  const p = pending.get(data.id);
  if (!p) return;
  pending.delete(data.id);
  data.error ? p.reject(Error(data.error)) : p.resolve(data.result);
};
worker.onerror = () => {
  for (const p of pending.values())
    p.reject(
      Error("Crypto worker failed. Reload and restore your encrypted backup."),
    );
  pending.clear();
  say("Crypto worker unavailable. No new signing operation is possible.");
};
function ui() {
  for (const b of document.querySelectorAll("button.button")) b.disabled = busy;
  $("#confirm-fund").disabled =
    busy || !$("#fund-consent").checked || fundUnknown;
  $("#broadcast").disabled =
    busy ||
    !plan ||
    plan.preflight?.state !== "preflight" ||
    !$("#spend-consent").checked ||
    ["pending", "unknown"].includes(attempt?.state);
  $("#mode").disabled = Boolean(identity) || busy;
  $("#create").textContent = identity
    ? "Create a different identity"
    : "Create disposable identity";
  $("#identity-details").hidden = !identity;
  $("#identity-badge").textContent = identity
    ? identity.mode === 2
      ? "AND HYBRID"
      : "PQ ONLY"
    : "NOT CREATED";
  $("#session-state").textContent = identity
    ? "Recipient loaded"
    : "No identity loaded";
  $("#session-fingerprint").textContent = identity
    ? "Fingerprint " +
      (metaFingerprint(identity.meta) || short(identity.fingerprint))
    : "Create a disposable recipient to begin.";
  $("#meta").value = identity?.meta || "";
  $("#backup-status").textContent = backedUp
    ? "Encrypted backup exported this session"
    : "Not exported this session";
  $("#backup").disabled = busy || !identity;
  $("#generate").disabled = busy;
  $("#prepare").disabled =
    busy ||
    !identity ||
    !outputs.some((o) => o.owned) ||
    ["pending", "unknown"].includes(attempt?.state);
  $("#receive-details").hidden = !selected;
  $("#fund").disabled = busy || !selected || fundUnknown;
  $("#announce").disabled = busy || !selected || fundUnknown;
  $("#refresh-output").disabled = busy || !selected;
  $("#plan-details").hidden = !plan;
  $("#receipt-panel").hidden = !attempt;
  $("#connect").textContent = account ? short(account) : "Connect test wallet";
  $("#output-count").textContent = String(outputs.length);
}
async function run(fn) {
  if (busy) return;
  busy = true;
  ui();
  try {
    await fn();
  } catch (e) {
    say(e.message || "Operation failed.");
  } finally {
    busy = false;
    ui();
  }
}
function tab(name) {
  if (!["identity", "receive", "spend", "evidence"].includes(name)) return;
  for (const p of document.querySelectorAll(".tab-panel"))
    p.hidden = p.id !== "tab-" + name;
  for (const b of document.querySelectorAll("nav [data-tab]")) {
    if (b.dataset.tab === name) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
}
for (const b of document.querySelectorAll("[data-tab]"))
  b.addEventListener("click", () => tab(b.dataset.tab));
function download(name, data) {
  const url = URL.createObjectURL(
      new Blob([json(data)], { type: "application/json" }),
    ),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function copy(value, label) {
  try {
    await navigator.clipboard.writeText(value);
    say(label + " copied.");
  } catch {
    say("Clipboard unavailable. Select the value to copy it manually.");
  }
}
async function invalidate() {
  revision++;
  plan = null;
  $("#spend-consent").checked = false;
  $("#simulation-status").textContent =
    "No network preflight for the current inputs.";
  ui();
  await cryptoCall("invalidate");
}
function ownedOptions() {
  const select = $("#spend-output"),
    previous = select.value;
  select.replaceChildren();
  for (const o of outputs.filter((o) => o.owned)) {
    const option = document.createElement("option");
    option.value = o.address;
    option.textContent =
      short(o.address) + (o.mode === 2 ? " · AND hybrid" : " · PQ only");
    select.append(option);
  }
  if (!select.options.length) {
    const op = document.createElement("option");
    op.value = "";
    op.textContent = "Generate or discover an owned output first";
    select.append(op);
  }
  if ([...select.options].some((o) => o.value === previous))
    select.value = previous;
}
function renderOutputs() {
  const list = $("#output-list");
  list.replaceChildren();
  for (const o of outputs) {
    const b = document.createElement("button");
    b.className =
      "output-item" + (selected?.address === o.address ? " active" : "");
    const code = document.createElement("b"),
      note = document.createElement("span");
    code.textContent = short(o.address);
    note.textContent =
      (o.owned ? "Owned · " : "External recipient · ") +
      (o.balance === undefined
        ? "Balance unchecked"
        : formatEther(o.balance) + " ETH");
    b.append(code, note);
    b.addEventListener("click", () => {
      selected = o;
      showSelected();
      tab("receive");
    });
    list.append(b);
  }
  if (!outputs.length) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent =
      "Fresh addresses appear here. No sample balances or activity.";
    list.append(p);
  }
  ownedOptions();
  ui();
}
function showSelected() {
  if (!selected) return;
  $("#output-address").textContent = selected.address;
  $("#output-explorer").href = EXPLORER + "/address/" + selected.address;
  $("#balance-status").textContent =
    selected.balance === undefined
      ? "Balance not queried. No background polling."
      : formatEther(selected.balance) +
        " ETH · " +
        (selected.code === "0x"
          ? "Not deployed"
          : selected.code?.toLowerCase() === selected.runtime.toLowerCase()
            ? "Expected GHOST runtime"
            : "Unexpected code; do not spend");
  renderOutputs();
}
function addOutput(o, owned) {
  let found = outputs.find(
    (x) => x.address.toLowerCase() === o.address.toLowerCase(),
  );
  if (!found) {
    if (outputs.length >= 100)
      throw Error(
        "Session output limit reached. Back up and start a separate identity.",
      );
    found = { ...o, owned };
    outputs.push(found);
  } else if (owned) found.owned = true;
  selected = found;
  showSelected();
  return found;
}
async function readSelected(o = selected) {
  if (!o) throw Error("Select a receiving account.");
  Object.assign(o, await outputState(rpc, o.address));
  if (selected === o) showSelected();
  return o;
}
$("#create").addEventListener("click", () =>
  run(async () => {
    if (
      identity &&
      !confirm(
        "Replace this identity? Unsaved keys and pending output records will be lost. Keep your encrypted backup and discovery envelopes.",
      )
    )
      return;
    say("Generating hybrid discovery keys and a leanSPHINCS recipient…");
    const next = await cryptoCall("create", { mode: Number($("#mode").value) });
    identity = next;
    outputs = [];
    selected = null;
    backedUp = false;
    attempt = null;
    fundHash = null;
    fundUnknown = false;
    await invalidate();
    $("#recipient-meta").value = identity.meta;
    showRecipientFingerprint();
    renderOutputs();
    say(
      "Disposable identity generated locally. Export an encrypted backup before funding.",
    );
  }),
);
$("#open-receive").addEventListener("click", () => {
  if (identity) $("#recipient-meta").value = identity.meta;
  showRecipientFingerprint();
  tab("receive");
});
$("#copy-meta").addEventListener("click", () =>
  copy(identity?.meta || "", "Public meta-address"),
);
$("#copy-paylink").addEventListener("click", () =>
  identity
    ? copy(
        paymentLink(identity.meta),
        "Payment link (fingerprint " + metaFingerprint(identity.meta) + ")",
      )
    : say("Create or restore a recipient first."),
);
function showRecipientFingerprint() {
  const v = $("#recipient-meta").value.trim(),
    f = metaFingerprint(v),
    line = $("#recipient-fingerprint");
  line.hidden = !v;
  line.dataset.state = f ? "ok" : "invalid";
  line.textContent = f
    ? "Recipient fingerprint " +
      f +
      ". Compare it with the fingerprint the recipient shared before you pay."
    : "Not a complete 1,303-byte GHOST meta-address.";
}
$("#recipient-meta").addEventListener("input", showRecipientFingerprint);
function loadPaymentRequest() {
  const meta = parsePaymentHash(location.hash);
  if (!meta) return;
  $("#recipient-meta").value = meta;
  showRecipientFingerprint();
  tab("receive");
  say(
    "Payment request loaded. Check the recipient fingerprint, then generate a fresh stealth address.",
  );
}
window.addEventListener("hashchange", loadPaymentRequest);
loadPaymentRequest();
$("#backup").addEventListener("click", () =>
  run(async () => {
    const password = $("#backup-password").value;
    try {
      const envelope = await cryptoCall("backup", { password });
      download("ghost-encrypted-backup.ghost", envelope);
      backedUp = true;
      say(
        "Encrypted backup download started. Verify you saved the file; GHOST cannot recover it or its passphrase.",
      );
    } finally {
      $("#backup-password").value = "";
    }
  }),
);
$("#restore").addEventListener("click", () =>
  run(async () => {
    const file = $("#restore-file").files[0];
    if (!file || file.size > 1000000)
      throw Error("Choose a GHOST encrypted backup smaller than 1 MB.");
    if (
      identity &&
      !confirm("Replace the currently loaded identity? Keep its backup first.")
    )
      return;
    try {
      const v = await cryptoCall("restore", {
        envelope: JSON.parse(await file.text()),
        password: $("#restore-password").value,
      });
      identity = v.identity;
      outputs = v.outputs.map((o) => ({ ...o, owned: true }));
      selected = outputs[0] || null;
      attempt = null;
      fundUnknown = false;
      fundHash = null;
      backedUp = true;
      await invalidate();
      $("#mode").value = String(identity.mode);
      $("#recipient-meta").value = identity.meta;
      showRecipientFingerprint();
      renderOutputs();
      showSelected();
      say(
        "Identity restored locally. Recheck transaction history and balances before spending.",
      );
    } finally {
      $("#restore-password").value = "";
      $("#restore-file").value = "";
    }
  }),
);
$("#generate").addEventListener("click", () =>
  run(async () => {
    say("Encapsulating fresh hybrid randomness and computing CREATE2…");
    const meta = $("#recipient-meta").value.trim();
    const o = await cryptoCall("generate", { meta });
    const own = await cryptoCall("scan", { envelope: o.envelope }).catch(
      () => null,
    );
    addOutput(o, Boolean(own));
    say(
      "Fresh counterfactual address generated. No account was deployed and no transaction was sent.",
    );
  }),
);
$("#copy-address").addEventListener("click", () =>
  copy(selected?.address || "", "Receiving address"),
);
$("#export-envelope").addEventListener("click", () => {
  if (!selected) return;
  download(
    "ghost-discovery-" + selected.address.slice(2, 10) + ".json",
    selected.envelope,
  );
  saved.add(selected.address);
  say(
    "Public discovery envelope download started. It carries announcement data, not recipient secret keys.",
  );
});
$("#refresh-output").addEventListener("click", () =>
  run(async () => {
    await readSelected();
    say("Balance and code checked against the Hegota network.");
  }),
);
function walletUpdate() {
  revision++;
  plan = null;
  account = null;
  $("#spend-consent").checked = false;
  $("#fund-dialog").close();
  ui();
  say("Wallet account or network changed. Reconnect and review again.");
  cryptoCall("invalidate");
}
$("#connect").addEventListener("click", () =>
  run(async () => {
    if (account) {
      provider?.removeListener?.("accountsChanged", walletUpdate);
      provider?.removeListener?.("chainChanged", walletUpdate);
      provider = null;
      account = null;
      say(
        "Wallet disconnected locally. Wallet permissions remain in your wallet settings.",
      );
      return;
    }
    const p = window.ethereum;
    if (!p?.request)
      throw Error(
        "Open GHOST in an installed wallet browser. No wallet was detected.",
      );
    const accounts = await p.request({ method: "eth_requestAccounts" });
    if (!accounts?.length || !isAddress(accounts[0]))
      throw Error("Wallet returned no valid account.");
    provider?.removeListener?.("accountsChanged", walletUpdate);
    provider?.removeListener?.("chainChanged", walletUpdate);
    provider = p;
    account = getAddress(accounts[0]);
    p.on?.("accountsChanged", walletUpdate);
    p.on?.("chainChanged", walletUpdate);
    if ((await p.request({ method: "eth_chainId" })) !== CHAIN_HEX) {
      say(
        "Wallet connected on another network. Add Hegota in your wallet: chain 705632405; RPC " +
          RPC +
          ". Funding stays blocked.",
      );
      return;
    }
    say(
      "Wallet connected on Hegota. It funds outputs; recipient PQ keys stay separate.",
    );
  }),
);
$("#fund").addEventListener("click", () =>
  run(async () => {
    if (!selected) throw Error("Generate an output first.");
    if (!provider || !account)
      throw Error("Connect an installed wallet first.");
    if (selected.owned && !backedUp)
      throw Error("Export your encrypted backup before funding this output.");
    if (!saved.has(selected.address))
      throw Error(
        "Export this output’s public discovery envelope before funding.",
      );
    const value = parseEther($("#fund-amount").value);
    if (value <= 0n || value > 10000000000000000n)
      throw Error(
        "Funding amount must be greater than 0 and at most 0.01 ETH.",
      );
    if ((await provider.request({ method: "eth_chainId" })) !== CHAIN_HEX)
      throw Error("Switch your wallet to Hegota first.");
    await assertDevnet(rpc);
    const rows = [
      ["Network", "Hegota · 705632405"],
      ["From", account],
      ["Receiving account", selected.address],
      ["Amount", formatEther(value) + " ETH"],
      [
        "Gas",
        "Wallet simulation and estimate before submission; wallet sets final fees",
      ],
    ];
    $("#fund-review").replaceChildren();
    for (const [k, v] of rows) {
      const row = document.createElement("div"),
        dt = document.createElement("dt"),
        dd = document.createElement("dd");
      dt.textContent = k;
      dd.textContent = v;
      row.append(dt, dd);
      $("#fund-review").append(row);
    }
    fundOutput = { address: selected.address, from: account, value };
    $("#fund-consent").checked = false;
    $("#fund-dialog").showModal();
  }),
);
$("#fund-consent").addEventListener("change", ui);
$("#confirm-fund").addEventListener("click", () =>
  run(async () => {
    if (!$("#fund-consent").checked || !fundOutput || fundUnknown)
      throw Error("Review and accept the funding conditions.");
    const review = fundOutput;
    $("#fund-dialog").close();
    fundUnknown = true;
    try {
      const h = await sendFunding(provider, {
        from: review.from,
        to: review.address,
        value: review.value,
      });
      if (!/^0x[0-9a-f]{64}$/i.test(h))
        throw Error(
          "Wallet returned an invalid hash. Check wallet activity before retrying.",
        );
      fundHash = h;
      fundUnknown = false;
      $("#fund-status").textContent =
        "Funding submitted: " + h + " · awaiting a receipt";
      $("#check-funding").hidden = false;
      say("Funding submitted once. Check its receipt before announcing.");
    } catch (e) {
      if (
        e.code === 4001 ||
        e.code === -32000 ||
        e.message.startsWith("Switch") ||
        e.message.startsWith("Wallet account") ||
        e.message.startsWith("Unexpected")
      )
        fundUnknown = false;
      throw Error(
        fundUnknown
          ? "Funding result is uncertain. Check wallet activity before any retry."
          : e.message,
      );
    }
  }),
);
$("#check-funding").addEventListener("click", () =>
  run(async () => {
    if (!fundHash) return;
    await assertDevnet(rpc);
    const receipt = await rpc("eth_getTransactionReceipt", [fundHash]);
    if (!receipt) {
      say("Funding has no receipt yet. Nothing was resubmitted.");
      return;
    }
    if (
      receipt.transactionHash?.toLowerCase() !== fundHash.toLowerCase() ||
      receipt.to?.toLowerCase() !== fundOutput?.address.toLowerCase()
    )
      throw Error("Funding receipt does not match the reviewed output.");
    $("#fund-status").textContent =
      receipt.status === "0x1"
        ? "Funding included in block " +
          BigInt(receipt.blockNumber) +
          ". Inclusion may reorganize."
        : "Funding reverted. Gas may have been spent.";
    await readSelected(outputs.find((o) => o.address === fundOutput.address));
  }),
);
const announceAbi = parseAbi([
  "function announce(uint256 schemeId,address stealthAddress,bytes ephemeralPubKey,bytes metadata)",
  "event Announcement(uint256 indexed schemeId,address indexed stealthAddress,address indexed caller,bytes ephemeralPubKey,bytes metadata)",
]);
$("#announce").addEventListener("click", () =>
  run(async () => {
    if (!provider || !account || !selected)
      throw Error("Select an output and connect your test wallet first.");
    const o = await readSelected();
    if (o.balance === 0n)
      throw Error("This output has no confirmed test balance. Fund it first.");
    if ((await provider.request({ method: "eth_chainId" })) !== CHAIN_HEX)
      throw Error("Switch the wallet to Hegota.");
    if ((await rpc("eth_getCode", [ANNOUNCER, "latest"])) === "0x")
      throw Error("Canonical announcer has no code.");
    if (
      !confirm(
        "Publish this payment announcement on Hegota? It is a second gas-paying transaction, separate from funding.",
      )
    )
      return;
    const e = o.envelope,
      tx = {
        from: account,
        to: ANNOUNCER,
        chainId: CHAIN_HEX,
        value: "0x0",
        data: encodeFunctionData({
          abi: announceAbi,
          functionName: "announce",
          args: [EXPERIMENTAL_SCHEME, o.address, e.ephemeralPubKey, e.metadata],
        }),
      };
    await provider.request({ method: "eth_call", params: [tx, "pending"] });
    const gas = BigInt(
      await provider.request({ method: "eth_estimateGas", params: [tx] }),
    );
    if (gas <= 0n || gas > 1000000n)
      throw Error("Unexpected announcement gas estimate.");
    if ((await provider.request({ method: "eth_chainId" })) !== CHAIN_HEX)
      throw Error("Wallet network changed.");
    const h = await provider.request({
      method: "eth_sendTransaction",
      params: [{ ...tx, gas: toHex((gas * 120n) / 100n) }],
    });
    say(
      "Announcement submitted once: " +
        h +
        ". Check explorer inclusion; this is not an assigned scheme ID.",
    );
  }),
);
$("#scan-envelope").addEventListener("click", () =>
  run(async () => {
    const text = $("#envelope-input").value;
    if (text.length > 10000) throw Error("Discovery envelope is too large.");
    const o = await cryptoCall("scan", { envelope: JSON.parse(text) });
    if (!o)
      throw Error(
        "No match for this identity. The address, view tag and full commitment must all match.",
      );
    addOutput(o, true);
    say(
      "Envelope matches this recipient’s hybrid discovery keys and full counterfactual address. Balance has not been checked.",
    );
  }),
);
$("#scan-chain").addEventListener("click", () =>
  run(async () => {
    if (!identity) throw Error("Load a recipient identity first.");
    await assertDevnet(rpc);
    const head = BigInt(await rpc("eth_blockNumber")),
      input = $("#scan-from").value.trim();
    if (input && !/^\d{1,16}$/.test(input))
      throw Error("Enter a non-negative starting block.");
    const start = input ? BigInt(input) : head > 499n ? head - 499n : 0n;
    if (start > head || head - start > 499n)
      throw Error(
        "Choose a start within the latest 500 blocks. Scan a saved envelope for older payments in this build.",
      );
    const logs = await rpc("eth_getLogs", [
      {
        address: ANNOUNCER,
        fromBlock: toHex(start),
        toBlock: toHex(head),
        topics: [
          keccak256(toHex("Announcement(uint256,address,address,bytes,bytes)")),
          toHex(EXPERIMENTAL_SCHEME, { size: 32 }),
        ],
      },
    ]);
    if (!Array.isArray(logs) || logs.length > 500)
      throw Error("Log volume exceeds the bounded scan limit.");
    let matched = 0;
    for (const log of logs) {
      try {
        if (
          log.removed ||
          log.address?.toLowerCase() !== ANNOUNCER.toLowerCase()
        )
          continue;
        const { args } = decodeEventLog({
          abi: announceAbi,
          data: log.data,
          topics: log.topics,
          strict: true,
        });
        if (args.schemeId !== EXPERIMENTAL_SCHEME) continue;
        const o = await cryptoCall("scan", {
          envelope: {
            schema: "ghost/announcement/v1",
            accountVersion: ACCOUNT_VERSION,
            chainId: DEVNET_ID,
            schemeId: String(args.schemeId),
            stealthAddress: args.stealthAddress,
            ephemeralPubKey: args.ephemeralPubKey,
            metadata: args.metadata,
          },
        });
        if (o) {
          addOutput(o, true);
          matched++;
        }
      } catch {}
    }
    say(
      "Scanned blocks " +
        start +
        "–" +
        head +
        ": " +
        matched +
        " matching announcements. Older history was not searched.",
    );
  }),
);
for (const id of ["destination", "spend-amount", "fee-budget", "spend-output"])
  $("#" + id).addEventListener("input", () => invalidate());
$("#prepare").addEventListener("click", () =>
  run(async () => {
    const expected = ++revision,
      o = outputs.find(
        (o) => o.address === $("#spend-output").value && o.owned,
      );
    if (!o) throw Error("Choose an owned output first.");
    plan = null;
    ui();
    const destination = $("#destination").value.trim(),
      amount = parseEther($("#spend-amount").value),
      maxFee = parseEther($("#fee-budget").value);
    if (!isAddress(destination))
      throw Error("Enter a valid Ethereum destination address.");
    say(
      "Checking output balance, nonce and factory code on the Hegota network…",
    );
    await readSelected(o);
    const factoryCode = await rpc("eth_getCode", [FACTORY, "latest"]);
    if (keccak256(factoryCode) !== FACTORY_CODE_HASH)
      throw Error(
        "The deterministic factory is absent or its code differs from the Hegota network factory.",
      );
    if (o.code !== "0x" && o.code.toLowerCase() !== o.runtime.toLowerCase())
      throw Error("Unexpected output code. GHOST refuses to sign.");
    if (amount + maxFee > o.balance)
      throw Error(
        "Insufficient ETH. The output must cover the transfer plus the maximum total fee budget.",
      );
    say("Signing and verifying the leanSPHINCS frame proof locally…");
    const result = await cryptoCall("prepare", {
      envelope: o.envelope,
      options: {
        destination,
        amount,
        maxFee,
        nonce: o.nonce,
        deployed: o.code !== "0x",
      },
    });
    if (expected !== revision) {
      await cryptoCall("invalidate");
      throw Error("Spend inputs changed. Review and prepare again.");
    }
    plan = result;
    $("#spend-consent").checked = false;
    $("#local-proof").textContent =
      "Local leanSPHINCS verification passed · " +
      result.signatureBytes.toLocaleString() +
      "-byte signature · " +
      (o.mode === 2 ? "AND hybrid with a one-time EC proof" : "PQ-only claim");
    $("#frame-list").replaceChildren();
    for (const f of result.summary.frames) {
      const li = document.createElement("li"),
        b = document.createElement("b"),
        s = document.createElement("small");
      b.textContent =
        f.mode +
        (f.mode === "DEFAULT"
          ? " · deploy account"
          : f.mode === "VERIFY"
            ? " · approve spend"
            : "");
      s.textContent =
        f.executionBudget.toLocaleString() +
        " execution / " +
        f.stateBudget.toLocaleString() +
        " state budget";
      li.append(b, s);
      $("#frame-list").append(li);
    }
    $("#plan-fee").textContent =
      "Maximum total fee: " +
      formatEther(maxFee) +
      " ETH. These are requested budgets, limits you authorize before signing.";
    $("#simulation-status").textContent = "No network preflight has run.";
    say(
      "Signed transaction plan prepared. Review the destination, amount and frame budgets before approving submission.",
    );
  }),
);
$("#spend-consent").addEventListener("change", ui);
$("#simulate").addEventListener("click", () =>
  run(async () => {
    if (!plan) throw Error("Prepare a plan first.");
    const review = plan;
    review.preflight = null;
    try {
      const result = await preflight(rpc, review.tx);
      if (plan !== review) return;
      review.preflight = result;
      $("#simulation-status").textContent = "RPC preflight: " + result.text;
    } catch (e) {
      if (plan !== review) return;
      $("#simulation-status").textContent =
        "Preflight unavailable or rejected: " +
        e.message +
        ". No spendability result is claimed.";
      say(
        "RPC preflight did not pass. Submission stays blocked; no transaction was sent.",
      );
    }
  }),
);
$("#download-plan").addEventListener("click", () => {
  if (plan)
    download("ghost-frame-plan.json", {
      ...plan.summary,
      localProofVerified: plan.localVerified,
      transactionHash: plan.hash,
      exportedAt: new Date().toISOString(),
    });
});
$("#broadcast").addEventListener("click", () =>
  run(async () => {
    if (
      !plan ||
      plan.preflight?.state !== "preflight" ||
      !$("#spend-consent").checked ||
      ["pending", "unknown"].includes(attempt?.state)
    )
      throw Error("Prepare and explicitly approve a transaction plan.");
    const review = plan;
    await assertDevnet(rpc);
    const o = outputs.find(
      (o) => o.address.toLowerCase() === review.tx.sender.toLowerCase(),
    );
    const latest = await outputState(rpc, o.address);
    if (
      keccak256(await rpc("eth_getCode", [FACTORY, "latest"])) !==
      FACTORY_CODE_HASH
    )
      throw Error("Factory code changed. Refusing submission.");
    if (
      latest.code !== "0x" &&
      latest.code.toLowerCase() !== o.runtime.toLowerCase()
    )
      throw Error("Output code changed. Refusing submission.");
    if (
      latest.nonce !== review.tx.nonce ||
      latest.balance <
        BigInt("0x" + review.tx.frames.at(-1).data.slice(42)) + review.tx.maxFee
    )
      throw Error("Output nonce or balance changed. Prepare again.");
    await preflight(rpc, review.tx);
    const signed = await cryptoCall("signed", { hash: review.hash });
    plan = null;
    attempt = {
      hash: signed.hash,
      state: "unknown",
      sender: review.tx.sender,
      nonce: review.tx.nonce,
      frameCount: review.tx.frames.length,
      destination: getAddress("0x" + review.tx.frames.at(-1).data.slice(2, 42)),
      amount: BigInt("0x" + review.tx.frames.at(-1).data.slice(42)),
      runtime: o.runtime,
    };
    $("#spend-hash").textContent = attempt.hash;
    $("#spend-explorer").href = EXPLORER + "/tx/" + attempt.hash;
    $("#receipt-data").textContent = "";
    $("#spend-result").textContent = "Submitting once. Awaiting RPC response.";
    ui();
    try {
      const returned = await broadcast(rpc, signed);
      if (returned.toLowerCase() !== signed.hash.toLowerCase())
        throw Error(
          "RPC transaction hash differs from the locally computed hash. Reconcile through the explorer.",
        );
      attempt.state = "pending";
      $("#spend-result").textContent =
        "RPC returned a hash. Inclusion is not established. Read frame receipts.";
      say("Spend submitted once. No automatic retry or polling is running.");
    } catch (e) {
      attempt.state = e.rejected ? "rejected" : "unknown";
      $("#spend-result").textContent = e.rejected
        ? "RPC rejected this attempt: " + e.message
        : "Submission outcome uncertain: " +
          e.message +
          ". Reconcile before any retry.";
      say($("#spend-result").textContent);
    } finally {
      $("#spend-consent").checked = false;
    }
  }),
);
$("#check-receipt").addEventListener("click", () =>
  run(async () => {
    if (!attempt) return;
    const { receipt, result } = await inspectSpend(rpc, attempt);
    if (result.state === "included" || result.state === "failed")
      attempt.state = result.state;
    $("#spend-result").textContent = result.text;
    $("#receipt-data").textContent = receipt
      ? json({
          topLevelStatus: receipt.status,
          frameResult: result,
          blockNumber: receipt.blockNumber,
        })
      : "";
    if (result.paymentVerified)
      $("#ghost-evidence").textContent =
        "This session: payment and account code verified; not finalized";
    say(result.text);
  }),
);
$("#probe").addEventListener("click", () =>
  run(async () => {
    try {
      await assertDevnet(rpc);
      const head = BigInt(await rpc("eth_blockNumber"));
      $("#network-status").textContent =
        "Connected · block " +
        head +
        " · checked " +
        new Date().toLocaleTimeString();
      say(
        "Hegota chain ID verified. Frame execution support is checked only by a spend attempt, not inferred from chain ID.",
      );
    } catch (e) {
      $("#network-status").textContent = "Unavailable: " + e.message;
      throw e;
    }
  }),
);
$("#clear-session").addEventListener("click", () =>
  run(async () => {
    if (
      identity &&
      !confirm(
        "Clear this session’s keys? Only an encrypted backup can restore them. Discovery records will also be cleared.",
      )
    )
      return;
    await cryptoCall("clear");
    identity = null;
    outputs = [];
    selected = null;
    backedUp = false;
    plan = null;
    attempt = null;
    saved.clear();
    $("#meta").value = "";
    $("#recipient-meta").value = "";
    showRecipientFingerprint();
    $("#envelope-input").value = "";
    $("#receipt-data").textContent = "";
    renderOutputs();
    say(
      "Session keys released and buffers cleared where supported. JavaScript cannot guarantee complete memory erasure.",
    );
  }),
);
window.addEventListener("beforeunload", (e) => {
  if (identity) {
    e.preventDefault();
    e.returnValue = "";
  }
});
ui();
