import { formatEther, parseEther, toHex } from "viem";
import { enrollPasskey, passkeyPassword } from "./passkey.mjs";
import {
  BRAND,
  CHAIN_HEX,
  EXPLORER,
  PROPOSAL_URL,
  SPEND_DISCLOSURE,
} from "./config.mjs";
import {
  faucetURL,
  journeyModel,
  JOURNEY_STEPS,
  frameIllustration,
} from "./journey.mjs";
import { RAILGUN_FLOW } from "./railgun-journey.mjs";
import {
  identityFingerprint,
  paymentLink,
  signingSlots,
  slotMessage,
} from "./identity.mjs";
import { LABEL_MAX, historyCsv } from "./labels.mjs";
import { checkDestination, recentDestinations } from "./destination.mjs";
import { RAILGUN_DOCS } from "./railgun-policy.mjs";
const app = document.querySelector("#app"),
  approval = new URL(location.href).searchParams.get("approval");
let status,
  balances = {},
  busy = false,
  screen =
    new URL(location.href).searchParams.get("view") === "learn"
      ? "learn"
      : "home",
  revealTimer,
  guideStep = 0,
  selectedOutput = null,
  lastScan = null,
  balanceCheckedAt = null;
let railgunStep = 0;
const api = async (action, ...args) => {
  const r = await chrome.runtime.sendMessage({ target: "ui", action, args });
  if (!r?.ok) throw Error(r?.error?.message || "Wallet unavailable");
  return r.result;
};
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function text(text, cls) {
  return el("p", text, cls);
}
function button(label, fn, cls = "") {
  const b = el("button", label, cls);
  b.type = "button";
  b.addEventListener("click", () => run(fn));
  return b;
}
function field(
  label,
  { type = "text", value = "", placeholder = "", multiline = false } = {},
) {
  const wrap = el("label"),
    input = el(multiline ? "textarea" : "input");
  wrap.append(el("span", label));
  if (!multiline) input.type = type;
  input.value = value;
  input.placeholder = placeholder;
  input.autocomplete = type === "password" ? "off" : "on";
  input.spellcheck = false;
  wrap.append(input);
  return { wrap, input };
}
function row(...nodes) {
  const e = el("div", undefined, "row");
  e.append(...nodes);
  return e;
}
function card(title, ...nodes) {
  const e = el("section", undefined, "card");
  if (title) e.append(el("h2", title));
  e.append(...nodes);
  return e;
}
function copied(b) {
  const label = b.dataset.label || b.textContent;
  b.dataset.label = label;
  b.textContent = "Copied ✓";
  b.classList.add("copied");
  clearTimeout(b.copiedTimer);
  b.copiedTimer = setTimeout(() => {
    b.textContent = label;
    b.classList.remove("copied");
  }, 1600);
}
function copyButton(label, value, after) {
  const b = button(
    label,
    async () => {
      await navigator.clipboard.writeText(
        typeof value === "function" ? value() : value,
      );
      copied(b);
      after?.();
    },
    "quiet",
  );
  b.setAttribute("aria-label", label);
  return b;
}
function copy(value) {
  return copyButton("Copy", value);
}
function groupedAddress(value) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) return el("code", value);
  const c = el("code", undefined, "address-grouped");
  c.title = value;
  c.append("0x");
  for (const g of value.slice(2).match(/.{1,4}/g))
    c.append(el("span", g, "address-group"));
  return c;
}
function address(value) {
  return row(groupedAddress(value), copy(value));
}
function eth(value) {
  return formatEther(BigInt(value ?? 0));
}
const BALANCE_STALE_MS = 30000;
let balanceLoading = false,
  balanceError = false;
// Hide balances: a privacy screen for screen sharing and public places.
// Only display changes; review and approval screens always show amounts.
const HIDE_KEY = "ghost.hideBalances";
let hideBalances = localStorage.getItem(HIDE_KEY) === "1";
const HIDDEN = "•••••• ETH";
function shown(value) {
  return hideBalances ? HIDDEN : eth(value) + " ETH";
}
function balanceText(addr) {
  if (balances[addr] !== undefined) return shown(balances[addr]);
  if (balanceLoading) return "Checking balance…";
  return balanceError ? "Balance unavailable" : "— ETH";
}
function balanceNote(addr) {
  if (balanceError && balances[addr] === undefined)
    return "Could not reach Hegota. Try Refresh balances.";
  if (balances[addr] === undefined) return "";
  if (BigInt(balances[addr]) === 0n)
    return "Not funded yet. Get test ETH from the faucet to start.";
  return balanceCheckedAt
    ? "Checked at " + new Date(balanceCheckedAt).toLocaleTimeString() + "."
    : "";
}
function balanceView(addr, cls) {
  const v = text(balanceText(addr), cls),
    n = text(balanceNote(addr), "muted balance-note");
  v.dataset.balance = addr;
  n.dataset.balanceNote = addr;
  return [v, n];
}
function paintBalances() {
  for (const e of app.querySelectorAll("[data-balance]"))
    e.textContent = balanceText(e.dataset.balance);
  for (const e of app.querySelectorAll("[data-balance-note]"))
    e.textContent = balanceNote(e.dataset.balanceNote);
}
async function loadBalances(force = false) {
  if (balanceLoading || !status?.wallet || status.locked) return;
  if (
    !force &&
    balanceCheckedAt &&
    Date.now() - balanceCheckedAt < BALANCE_STALE_MS
  )
    return;
  balanceLoading = true;
  balanceError = false;
  paintBalances();
  try {
    balances = await api("balances");
    balanceCheckedAt = Date.now();
  } catch {
    balanceError = true;
  } finally {
    balanceLoading = false;
  }
  paintBalances();
}
function message(value) {
  let e = document.querySelector("#notice");
  if (!e) {
    e = el("p", undefined, "notice");
    e.id = "notice";
    e.role = "alert";
    app.prepend(e);
  }
  e.textContent = value;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  document.querySelector("#notice")?.remove();
  app.setAttribute("aria-busy", "true");
  for (const b of app.querySelectorAll("button")) b.disabled = true;
  try {
    await fn();
  } catch (e) {
    message(e.message);
  } finally {
    busy = false;
    app.removeAttribute("aria-busy");
    for (const b of app.querySelectorAll("button"))
      b.disabled = b.dataset.unavailable === "true";
  }
}
function explorerLink(addr) {
  const a = el("a", "View on explorer", "button quiet");
  a.href = EXPLORER + "/address/" + addr;
  a.target = "_blank";
  a.rel = "noreferrer noopener";
  a.setAttribute("aria-label", "View " + addr + " on the Hegota explorer");
  return a;
}
function labelEditor(addr, current) {
  const wrap = el("div", undefined, "label-editor"),
    input = el("input");
  input.maxLength = LABEL_MAX;
  input.value = current;
  input.placeholder = "Private label, e.g. Client invoice";
  input.setAttribute("aria-label", "Label for " + addr);
  const save = button(
    current ? "Rename" : "Add label",
    async () => {
      const label = await api("setLabel", addr, input.value);
      await refresh();
      message(
        label
          ? `Labelled "${label}". Labels stay in your encrypted wallet and are never published.`
          : "Label removed.",
      );
    },
    "quiet",
  );
  wrap.append(input, save);
  return wrap;
}
function downloadText(name, body, type) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = el("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function download(name, data) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = el("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const blockLabel = (n) => Number(n).toLocaleString("en-US");
// Automatic discovery: one quiet scan per unlocked session, when the wallet
// opens. A manual scan waits for it so two scans never run at once.
let autoScan = null,
  autoScanState = "idle",
  autoScanNote = "";
function paintAutoScan() {
  for (const e of document.querySelectorAll("[data-autoscan]")) {
    e.textContent = autoScanNote;
    e.dataset.state = autoScanState;
  }
}
function autoDiscover() {
  if (autoScan || autoScanState !== "idle" || !status?.wallet || status.locked)
    return;
  autoScanState = "running";
  autoScanNote = "Checking for new payments…";
  paintAutoScan();
  autoScan = (async () => {
    let found = 0,
      r,
      calls = 0;
    try {
      do {
        r = await api("scan");
        found += r.found;
        if (!r.done)
          autoScanNote = `Checking for new payments: block ${blockLabel(r.to)} of ${blockLabel(r.head)}…`;
        paintAutoScan();
      } while (!r.done && ++calls < 50);
      lastScan = { ...r, found };
      autoScanState = "done";
      autoScanNote = found
        ? `Found ${found} new payment(s) automatically. Up to date through block ${blockLabel(r.to)}.`
        : `Up to date. Checked automatically through block ${blockLabel(r.to)}.`;
      if (found && !busy) await refresh();
    } catch {
      autoScanState = "failed";
      autoScanNote =
        "Automatic check did not finish. Use Discover payments to try again.";
    } finally {
      autoScan = null;
      paintAutoScan();
    }
  })();
}
async function discover() {
  if (autoScan) await autoScan.catch(() => {});
  let found = 0,
    r;
  do {
    r = await api("scan");
    found += r.found;
    if (!r.done)
      message(
        `Scanning announcements: block ${blockLabel(r.to)} of ${blockLabel(r.head)}…`,
      );
  } while (!r.done);
  lastScan = { ...r, found };
  await refresh();
  message(
    `Found ${found} new payment(s). Scanned through block ${blockLabel(r.to)}.`,
  );
}
async function refresh() {
  status = await api("status");
  await render();
}
function shell(title = "Your wallet") {
  app.replaceChildren();
  const header = el("header"),
    brand = el("div");
  brand.append(el("strong", "GHOST"), el("span", "Hegota Stealth Wallet"));
  const img = el("img");
  img.src = "mark.svg";
  img.alt = "";
  header.append(img, brand);
  const statusRow = row(
    el("span", "HEGOTA", "pill"),
    el("span", status?.locked ? "Locked" : "Local encrypted vault", "muted"),
  );
  statusRow.classList.add("status-row");
  if (status?.vaultExists && !status?.locked) {
    const lock = button(
      "Lock",
      async () => {
        await api("lock");
        await refresh();
      },
      "quiet lock-button",
    );
    lock.title = "Lock GHOST now";
    const eye = button(
      hideBalances ? "Show balances" : "Hide balances",
      () => {
        hideBalances = !hideBalances;
        localStorage.setItem(HIDE_KEY, hideBalances ? "1" : "0");
        render();
      },
      "quiet eye-button",
    );
    eye.setAttribute("aria-pressed", String(hideBalances));
    eye.title = "Hide amounts while sharing your screen";
    statusRow.append(eye, lock);
  }
  app.append(header, statusRow);
  app.append(el("h1", title));
  if (!status?.locked) {
    const nav = el("nav", undefined, "tabs");
    nav.setAttribute("aria-label", "Wallet sections");
    for (const [label, id] of [
      ["Wallet", "home"],
      ["Backup", "backup"],
      ["Learn", "learn"],
      ["RAILGUN", "railgun"],
      ["History", "history"],
    ]) {
      const b = button(
        label,
        () => {
          screen = id;
          render();
        },
        "quiet tab",
      );
      if (screen === id || (id === "home" && screen === "faucet"))
        b.setAttribute("aria-current", "page");
      nav.append(b);
    }
    app.append(nav);
  }
}
async function render() {
  clearTimeout(revealTimer);
  shell(
    approval
      ? "Website request"
      : screen === "backup"
        ? "Recovery & backup"
        : screen === "learn"
          ? "How stealth works"
          : screen === "railgun"
            ? "Private funding with RAILGUN"
            : screen === "faucet"
              ? "Get test ETH"
              : screen === "history"
                ? "Activity"
                : "Your wallet",
  );
  if (screen === "learn" && !approval) return learn();
  if (!status.vaultExists) return onboarding();
  if (status.locked) {
    autoScanState = "idle";
    autoScanNote = "";
    return locked();
  }
  if (approval) return approvalScreen();
  if (screen === "backup") return backup();
  if (screen === "history") return history();
  if (screen === "faucet") return faucet();
  if (screen === "railgun") return railgun();
  home();
  loadBalances();
  autoDiscover();
}
async function railgun() {
  const state = await api("railgunStatus");
  const statusLine = card(
    "Network",
    text(
      state.enabled
        ? "Deployment verification required"
        : "RAILGUN is not activated on this wallet network.",
      "muted",
    ),
  );
  statusLine.append(text("Wallet chain: " + state.chainId));
  app.append(statusLine);
  const diagram = el("section", undefined, "journey-map");
  diagram.setAttribute("role", "group");
  diagram.setAttribute("aria-label", "RAILGUN funding process");
  diagram.append(el("h2", "From public funding to a fresh receiving account"));
  const lane = el("div", undefined, "journey-lane");
  const nodes = [
    [
      "Funding account",
      shortAddress(status.wallet.address, "Your wallet"),
      "Public deposit",
      railgunStep < 2,
    ],
    [
      "RAILGUN",
      state.balance ? shown(state.balance.spendable) : "Private notes",
      "Local private-balance scan",
      railgunStep === 2 || railgunStep === 3,
    ],
    [
      "GHOST account",
      shortAddress(status.wallet.outputs[0]?.address, "Fresh address"),
      "Broadcaster withdrawal",
      railgunStep >= 4,
    ],
  ];
  nodes.forEach(([title, value, caption, active], index) => {
    if (index) lane.append(el("span", "→", "journey-arrow"));
    const node = el(
      "div",
      undefined,
      "journey-node" + (active ? " is-active" : ""),
    );
    node.append(el("strong", title), el("code", value), el("small", caption));
    lane.append(node);
  });
  diagram.append(lane);
  const tabs = el("div", undefined, "journey-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "RAILGUN funding steps");
  RAILGUN_FLOW.forEach((step, index) => {
    const tab = button(
      index + 1 + ". " + step.title,
      () => {
        railgunStep = index;
        render();
      },
      "journey-tab",
    );
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(index === railgunStep));
    tab.setAttribute("aria-controls", "railgun-step");
    tab.id = "railgun-step-" + index;
    tabs.append(tab);
  });
  const detail = el("div", undefined, "journey-detail");
  detail.id = "railgun-step";
  detail.setAttribute("role", "tabpanel");
  detail.setAttribute("aria-labelledby", "railgun-step-" + railgunStep);
  const step = RAILGUN_FLOW[railgunStep];
  detail.append(
    el("span", step.scope, "flow-tag"),
    el("h3", step.title),
    text(step.body),
  );
  diagram.append(tabs, detail);
  app.append(diagram);
  const controls = card("Private balance");
  if (state.address) controls.append(address(state.address));
  if (state.balance)
    controls.append(
      text(eth(state.balance.spendable) + " ETH spendable"),
      text(eth(state.balance.total) + " ETH total", "muted"),
    );
  else controls.append(text("Balance not synchronized", "muted"));
  const enabled = (b, available) => {
    b.dataset.unavailable = String(!available);
    b.disabled = !available;
    return b;
  };
  controls.append(
    row(
      enabled(
        button(
          "Connect private balance",
          async () => {
            await api("railgunConnect");
            await render();
          },
          "primary",
        ),
        state.enabled,
      ),
      enabled(
        button("Sync private balance", async () => {
          await api("railgunSync");
          await render();
        }),
        state.enabled && state.connected,
      ),
    ),
  );
  if (!state.enabled)
    controls.append(
      text(
        "Unavailable: RAILGUN is not activated on this wallet network, so these controls stay off. Nothing is sent.",
        "muted unavailable-note",
      ),
    );
  if (state.enabled && state.connected) {
    const amount = field("RAILGUN amount (ETH)", { placeholder: "0.001" });
    const fee = field("Maximum RAILGUN fee (ETH)", { value: "0.001" });
    const destination = el("select");
    destination.setAttribute("aria-label", "RAILGUN receiving address");
    for (const output of status.wallet.outputs) {
      const option = el("option", output.address);
      option.value = output.address;
      destination.append(option);
    }
    controls.append(
      amount.wrap,
      fee.wrap,
      destination,
      row(
        button("Review shield", () =>
          railgunReview("shield", amount.input.value, fee.input.value),
        ),
        enabled(
          button("Review withdrawal", () =>
            railgunReview(
              "unshield",
              amount.input.value,
              fee.input.value,
              destination.value,
            ),
          ),
          status.wallet.outputs.length > 0,
        ),
      ),
    );
  }
  app.append(controls);
  const docs = el("a", "RAILGUN developer documentation ↗");
  docs.href = RAILGUN_DOCS;
  docs.target = "_blank";
  docs.rel = "noopener noreferrer";
  app.append(docs);
  for (const h of state.history) {
    const entry = card(
      h.kind.toUpperCase() + " · " + h.state,
      text(shown(h.amount)),
    );
    if (h.hash) entry.append(address(h.hash));
    if (["unknown", "submitted", "submitting"].includes(h.state)) {
      const hash = field("Submission hash", { value: h.hash ?? "" });
      entry.append(
        hash.wrap,
        button("Check RAILGUN inclusion", async () => {
          await api("railgunReconcile", h.id, hash.input.value);
          await render();
        }),
      );
    }
    app.append(entry);
  }
}
async function railgunReview(kind, amount, maxFee, destination) {
  const review = await api("railgunPrepare", {
    kind,
    amount: String(parseEther(amount)),
    maxFee: String(parseEther(maxFee)),
    destination,
  });
  shell(
    kind === "shield"
      ? "Review private balance deposit"
      : "Review private balance withdrawal",
  );
  app.append(
    card(
      "RAILGUN review",
      text(eth(review.amount) + " ETH"),
      text("Maximum fee: " + eth(review.fee) + " ETH"),
      text("Gas paid by: " + review.gasPayer),
      ...(review.destination ? [address(review.destination)] : []),
      text(
        "Review expires at " + new Date(review.expires).toLocaleTimeString(),
        "muted",
      ),
      row(
        button(
          "Approve RAILGUN transaction",
          async () => {
            const result = await api("railgunApprove", review.id);
            await render();
            message("Submitted: " + result.hash);
          },
          "primary",
        ),
        button("Cancel RAILGUN review", async () => {
          await api("railgunCancel", review.id);
          await render();
        }),
      ),
    ),
  );
}
function onboarding() {
  app.append(
    button(
      "See the stealth process",
      () => {
        screen = "learn";
        render();
      },
      "quiet",
    ),
  );
  app.append(
    text(
      "Create a wallet or restore your recovery phrase. Keys are encrypted on this device.",
    ),
  );
  const pw = field("Wallet password", { type: "password" }),
    confirm = field("Confirm password", { type: "password" }),
    phrase = field("Recovery phrase (only when importing)", {
      multiline: true,
      placeholder: "Leave blank to create a new 24-word phrase",
    });
  const mode = el("select");
  mode.setAttribute("aria-label", "Stealth account protection");
  mode.append(
    new Option("Post-quantum account", "1"),
    new Option("Post-quantum + secp256k1 account", "2"),
  );
  const check = el("input");
  check.type = "checkbox";
  const consent = el("label", undefined, "check");
  consent.append(
    check,
    el(
      "span",
      "I will save my encrypted backup and recovery phrase before funding.",
    ),
  );
  app.append(
    card(
      "Set up GHOST",
      pw.wrap,
      confirm.wrap,
      phrase.wrap,
      mode,
      consent,
      button(
        "Create / import wallet",
        async () => {
          if (pw.input.value !== confirm.input.value)
            throw Error("Passwords do not match");
          if (!check.checked) throw Error("Confirm your backup responsibility");
          await api(
            "create",
            pw.input.value,
            phrase.input.value.trim() || null,
            Number(mode.value),
          );
          screen = "backup";
          await refresh();
        },
        "primary",
      ),
    ),
  );
  const file = field("Encrypted GHOST extension backup", { type: "file" });
  file.input.accept = ".json,application/json";
  file.input.classList.add("file-input");
  const fileName = el("span", "No backup selected", "file-name");
  const pick = el("span", "Choose backup file", "file-pick");
  pick.setAttribute("aria-hidden", "true");
  const picker = el("span", undefined, "file-picker");
  picker.append(pick, fileName);
  file.wrap.append(picker);
  file.input.addEventListener("change", () => {
    fileName.textContent = file.input.files[0]?.name || "No backup selected";
  });
  const restorePw = field("Backup password", { type: "password" });
  app.append(
    card(
      "Restore encrypted backup",
      file.wrap,
      restorePw.wrap,
      button("Restore backup", async () => {
        const f = file.input.files[0];
        if (!f || f.size > 1500000)
          throw Error("Choose a GHOST backup under 1.5 MB");
        await api("restore", JSON.parse(await f.text()), restorePw.input.value);
        await refresh();
      }),
    ),
  );
}
function locked() {
  const pw = field("Password", { type: "password" });
  const passkeyUnlock = status.passkey
    ? [
        button(
          "Unlock with passkey",
          async () => {
            const password = await passkeyPassword(await api("passkeyRecord"));
            await api("unlock", password);
            await refresh();
          },
          "primary passkey-unlock",
        ),
        text("Or use your password:", "muted"),
      ]
    : [];
  app.append(
    card(
      "Unlock GHOST",
      ...passkeyUnlock,
      pw.wrap,
      button(
        "Unlock wallet",
        async () => {
          await api("unlock", pw.input.value);
          await refresh();
        },
        status.passkey ? "quiet" : "primary",
      ),
      text(
        `Locks after ${(status.autoLockMinutes ?? 5) === 1 ? "1 minute" : (status.autoLockMinutes ?? 5) + " minutes"} without wallet activity and when the browser restarts.`,
        "muted",
      ),
    ),
  );
  pw.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter")
      run(async () => {
        await api("unlock", pw.input.value);
        await refresh();
      });
  });
  pw.input.focus();
  if (!approval)
    app.append(
      button(
        "Download encrypted backup",
        async () => download("ghost-wallet-backup.json", await api("backup")),
        "quiet",
      ),
    );
}
function home() {
  const w = status.wallet;
  app.append(
    card(
      "Funding account",
      address(w.address),
      ...balanceView(w.address, "balance"),
      row(
        button("Refresh balances", async () => {
          await loadBalances(true);
          if (balanceError) throw Error("Could not reach Hegota");
        }),
        button("Send ETH", () => send(w.address, false), "primary"),
        button("Get test ETH", () => {
          screen = "faucet";
          render();
        }),
      ),
      text(
        "Use this account for funding and connected websites. Transfer limit: 0.01 ETH.",
        "muted",
      ),
    ),
  );
  app.append(
    card(
      "Understand the journey",
      text(
        "Faucet → fresh address → public funding → local discovery → approved spend → verified receipt.",
      ),
      button(
        "Explore the stealth process",
        () => {
          screen = "learn";
          render();
        },
        "primary",
      ),
    ),
  );
  const meta = typeof w.meta === "string" ? w.meta : JSON.stringify(w.meta);
  const receive = field("Stealth receiving identity", {
    multiline: true,
    value: meta,
  });
  receive.input.readOnly = true;
  let fp = null;
  try {
    fp = identityFingerprint(meta);
  } catch {}
  const fingerprint = el("div", undefined, "fingerprint");
  if (fp)
    fingerprint.append(
      el("span", "Fingerprint", "fingerprint-label"),
      el("code", fp, "fingerprint-value"),
      text(
        "Share it with your identity. A sender who sees the same characters knows the identity was not swapped.",
        "muted",
      ),
    );
  app.append(
    card(
      "Stealth receive",
      receive.wrap,
      fingerprint,
      copyButton("Copy", meta, () => {
        if (fp) message("Receiving identity copied. Fingerprint " + fp + ".");
      }),
      ...(fp
        ? [
            copyButton(
              "Copy payment link",
              () => paymentLink(meta),
              () =>
                message(
                  "Payment link copied. It opens the GHOST Lab with your identity filled in. Fingerprint " +
                    fp +
                    ".",
                ),
            ),
          ]
        : []),
      row(
        button(
          "New receiving address",
          async () => {
            await api("generate");
            await refresh();
          },
          "primary",
        ),
        button("Discover payments", discover),
      ),
      (() => {
        const n = text(autoScanNote, "autoscan");
        n.dataset.autoscan = "";
        n.dataset.state = autoScanState;
        n.setAttribute("aria-live", "polite");
        return n;
      })(),
      text(
        (w.scannedTo
          ? `Scanned through block ${blockLabel(w.scannedTo)}. `
          : "") +
          "Each scan continues where the last one ended, so older announcements are not skipped. Keep encrypted backups for unpublished receiving envelopes.",
        "muted",
      ),
    ),
  );
  for (const o of w.outputs)
    app.append(
      card(
        w.labels?.[o.address.toLowerCase()] || "Receiving account",
        address(o.address),
        labelEditor(o.address, w.labels?.[o.address.toLowerCase()] ?? ""),
        ...balanceView(o.address),
        row(
          button("Fund", () => send(w.address, false, o.address)),
          button("Spend", () => send(o.address, true), "primary"),
          explorerLink(o.address),
          button(
            "Save envelope",
            () => download("ghost-payment-envelope.json", o.envelope),
            "quiet",
          ),
        ),
      ),
    );
  const envelope = field("Import payment envelope", {
    multiline: true,
    placeholder: "Paste the payment envelope JSON",
  });
  const slots = signingSlots(w.signatures),
    bar = el("div", undefined, "slot-bar"),
    fill = el("i");
  fill.style.width = slots.percent + "%";
  bar.append(fill);
  bar.dataset.level = slots.level;
  bar.role = "meter";
  bar.ariaValueNow = String(slots.used);
  bar.ariaValueMax = String(slots.total);
  bar.ariaLabel = "Post-quantum signing slots used";
  app.append(
    card(
      "Post-quantum signing",
      text(`${slots.used} of ${slots.total} signing slots used`, "slot-count"),
      bar,
      text(slotMessage(slots), slots.level === "ok" ? "muted" : "slot-warning"),
    ),
  );
  app.append(
    card(
      "Restore a receiving address",
      envelope.wrap,
      button("Import envelope", async () => {
        await api("importEnvelope", JSON.parse(envelope.input.value));
        await refresh();
      }),
    ),
  );
  const sites = card("Connected websites");
  if (!status.permissions.length) sites.append(text("No websites connected."));
  for (const site of status.permissions)
    sites.append(
      row(
        text(site),
        button(
          "Disconnect",
          async () => {
            await api("revoke", site);
            await refresh();
          },
          "quiet",
        ),
      ),
    );
  app.append(sites);
  const link = el("a", "Open full wallet");
  link.href = chrome.runtime.getURL("wallet.html");
  link.target = "_blank";
  const lockSelect = el("select");
  lockSelect.id = "auto-lock";
  lockSelect.setAttribute("aria-label", "Auto-lock time");
  for (const m of [1, 5, 15, 30])
    lockSelect.append(new Option(m === 1 ? "1 minute" : m + " minutes", m));
  lockSelect.value = String(status.autoLockMinutes ?? 5);
  lockSelect.addEventListener("change", () =>
    run(async () => {
      const m = await api("setAutoLock", Number(lockSelect.value));
      status.autoLockMinutes = m;
      message(
        `GHOST now locks after ${m === 1 ? "1 minute" : m + " minutes"} without wallet activity.`,
      );
    }),
  );
  const lockRow = el("label", undefined, "auto-lock");
  lockRow.append(el("span", "Auto-lock after"), lockSelect);
  app.append(
    card(
      "Security",
      lockRow,
      text(
        "GHOST also locks when the screen locks, when the browser restarts and after 12 hours.",
        "muted",
      ),
      passkeySettings(),
    ),
    link,
  );
}
function passkeySettings() {
  const box = el("div", undefined, "passkey-settings");
  box.append(el("h3", "Passkey unlock"));
  if (status.passkey) {
    box.append(
      text(
        "On since " +
          new Date(status.passkey.createdAt).toLocaleDateString() +
          ". Unlock with Touch ID, Windows Hello or a security key. Your password still works and is still needed to reveal the recovery phrase or erase the wallet.",
        "muted",
      ),
      button(
        "Remove passkey unlock",
        async () => {
          await api("passkeyRemove");
          await refresh();
          message(
            "Passkey unlock removed. You can also delete the GHOST passkey from your browser or device settings.",
          );
        },
        "quiet danger",
      ),
    );
    return box;
  }
  const pw = field("Wallet password", { type: "password" });
  box.append(
    text(
      "Unlock with Touch ID, Windows Hello or a security key instead of typing your password. It works on this device only, and needs a passkey with PRF support.",
      "muted",
    ),
    pw.wrap,
    button(
      "Set up passkey unlock",
      async () => {
        const password = pw.input.value;
        // Check the password first so a typo does not leave an unused passkey.
        await api("passkeyCheck", password);
        const record = await enrollPasskey(password);
        await api("passkeyEnroll", password, record);
        pw.input.value = "";
        await refresh();
        message(
          "Passkey unlock is on. Keep your password and encrypted backup: a passkey does not replace them.",
        );
      },
      "quiet",
    ),
  );
  return box;
}
function shortAddress(value, fallback) {
  return value ? value.slice(0, 8) + "…" + value.slice(-6) : fallback;
}
function processMap(model, wallet) {
  const diagram = el("div", undefined, "journey-map");
  diagram.setAttribute("role", "group");
  diagram.setAttribute("aria-label", "Stealth payment map");
  diagram.append(
    row(
      el("span", "PUBLIC ON-CHAIN", "flow-tag public-tag"),
      el("span", "Illustration · selecting a step sends nothing", "muted"),
    ),
  );
  const derive = el("div", undefined, "derivation-track");
  derive.append(
    el("span", "BEFORE THE TRANSFER", "flow-tag"),
    text("Public receiving identity + sender’s fresh randomness"),
    el("span", "↓", "derivation-arrow"),
    text("Fresh address + payment envelope"),
  );
  diagram.append(derive);
  const lane = el("div", undefined, "journey-lane");
  const nodes = [
    [
      "Funding account",
      wallet?.address,
      "Faucet funds land here",
      guideStep === 0 || guideStep === 2,
    ],
    [
      "Fresh receiving account",
      model.output?.address,
      "Holds the received ETH",
      [1, 2, 3].includes(guideStep),
    ],
    ["Destination", model.spend?.to, "Chosen when you spend", guideStep >= 4],
  ];
  nodes.forEach(([title, value, caption, active], index) => {
    if (index) lane.append(el("span", "→", "journey-arrow"));
    const node = el(
      "div",
      undefined,
      "journey-node" + (active ? " is-active" : ""),
    );
    node.append(
      el("strong", title),
      el("code", shortAddress(value, "Not selected")),
      el("small", caption),
    );
    if (value) node.title = value;
    lane.append(node);
  });
  diagram.append(lane);
  const local = el(
    "div",
    undefined,
    "local-track" + (guideStep === 1 || guideStep === 3 ? " is-active" : ""),
  );
  local.append(
    el("span", "LOCAL TO YOUR DEVICE", "flow-tag"),
    text(
      "Your keys → check the payment envelope → recognize the account you control.",
    ),
    text(
      "Share your public receiving identity with a compatible sender. The envelope helps your wallet find the payment; it is not a spending key.",
      "muted",
    ),
  );
  diagram.append(local);
  diagram.append(
    text(
      "Practice funding from your own account creates a public on-chain link. Stealth receiving is not a mixer: senders, amounts and withdrawals remain visible.",
      "privacy-note",
    ),
    text(SPEND_DISCLOSURE, "privacy-note"),
  );
  return diagram;
}
function renderFrames(steps, title) {
  const box = el("section", undefined, "frame-panel");
  box.append(el("h3", title));
  const list = el("ol", undefined, "frame-list");
  for (const step of steps.slice(0, 5)) {
    const item = el("li");
    item.append(
      el("span", String(step.index), "frame-number"),
      el("strong", step.label),
    );
    if (step.conditional) item.append(el("small", "First spend only"));
    list.append(item);
  }
  box.append(list);
  return box;
}
async function chooseStep(index, focus = true) {
  guideStep = Math.max(0, Math.min(5, index));
  await render();
  if (focus)
    document.querySelector('[data-journey-step="' + guideStep + '"]')?.focus();
}
function learn() {
  const w = status.locked ? null : status.wallet,
    model = journeyModel(w, balances, selectedOutput, lastScan);
  selectedOutput = model.output?.address ?? null;
  const proposal = el("a", "Read the original proposal ↗", "button-link");
  proposal.href = PROPOSAL_URL;
  proposal.target = "_blank";
  proposal.rel = "noopener noreferrer";
  proposal.referrerPolicy = "no-referrer";
  app.append(
    text(
      "Follow the money and see what stays local. The diagram explains the process; the status badges below use your wallet’s saved data and manually checked balances.",
      "intro",
    ),
    card(
      "Original proposal",
      text(
        "GHOST’s goal is to implement Sirius’s PQ Stealth Account Bootstrap proposal: receive before account deployment, then prove ownership, deploy, verify and spend in one frame transaction. The proposal explicitly discloses spend-time linkability.",
      ),
      proposal,
    ),
    processMap(model, w),
  );
  const tabs = el("div", undefined, "journey-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Stealth process steps");
  JOURNEY_STEPS.forEach((step, index) => {
    const tab = button(
      index + 1 + ". " + step.short,
      () => chooseStep(index),
      "journey-tab",
    );
    tab.id = "journey-tab-" + index;
    tab.dataset.journeyStep = index;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(guideStep === index));
    tab.setAttribute("aria-controls", "journey-detail");
    tab.tabIndex = guideStep === index ? 0 : -1;
    tab.addEventListener("keydown", (e) => {
      let next;
      if (e.key === "ArrowRight") next = (index + 1) % 6;
      else if (e.key === "ArrowLeft") next = (index + 5) % 6;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = 5;
      else return;
      e.preventDefault();
      run(() => chooseStep(next));
    });
    tabs.append(tab);
  });
  app.append(tabs);
  const step = JOURNEY_STEPS[guideStep],
    panel = card(
      step.title,
      text(model.badges[guideStep], "journey-status"),
      text(step.description),
    );
  panel.id = "journey-detail";
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", "journey-tab-" + guideStep);
  if (w) {
    if (w.outputs.length) {
      const selection = field("Receiving account for this walkthrough");
      const select = el("select");
      select.id = "journey-receiver";
      select.setAttribute(
        "aria-label",
        "Receiving account for this walkthrough",
      );
      for (const output of w.outputs)
        select.append(new Option(shortAddress(output.address), output.address));
      select.value = model.output.address;
      selection.input.replaceWith(select);
      select.addEventListener("change", () => {
        selectedOutput = select.value;
        run(() => render());
      });
      panel.append(selection.wrap);
    }
    if (guideStep === 0) {
      panel.append(
        address(w.address),
        button(
          "Get test ETH",
          () => {
            screen = "faucet";
            render();
          },
          "primary",
        ),
      );
    }
    if (guideStep === 1) {
      panel.append(
        button(
          "Create fresh receiving address",
          async () => {
            const output = await api("generate");
            selectedOutput = output.address;
            await refresh();
          },
          "primary",
        ),
      );
      if (model.output)
        panel.append(
          address(model.output.address),
          button("Save current encrypted backup", async () =>
            download("ghost-wallet-backup.json", await api("backup")),
          ),
        );
    }
    if (guideStep === 2) {
      if (model.output)
        panel.append(
          address(model.output.address),
          text(
            model.receivingBalance === null
              ? "Receiving balance not checked."
              : "Observed receiving balance: " +
                  eth(model.receivingBalance) +
                  " ETH",
          ),
          button(
            "Fund selected receiving account",
            () => send(w.address, false, model.output.address),
            "primary",
          ),
        );
      else panel.append(text("Create a receiving address in step 2 first."));
      panel.append(
        button("Refresh journey balances", async () => {
          balances = await api("balances");
          balanceCheckedAt = Date.now();
          await refresh();
        }),
      );
    }
    if (guideStep === 3) {
      panel.append(
        button("Scan announcements", discover, "primary"),
        button("Import a payment envelope", () => {
          screen = "home";
          render();
        }),
      );
      if (lastScan)
        panel.append(
          text(
            `Latest scan found ${lastScan.found} new payment(s), through block ${blockLabel(lastScan.to)}.`,
          ),
        );
      panel.append(
        text(
          "Each scan resumes from the last scanned block, back to the start of the network for imported wallets. Unpublished payments still need their saved envelope. Keep fresh encrypted backups.",
          "muted",
        ),
      );
    }
    if (guideStep === 4) {
      panel.append(
        renderFrames(frameIllustration(w.mode), "Illustrated frame sequence"),
        text(
          "Account creation is omitted when the receiving account is already deployed. The actual review shows exactly the frames prepared for your spend.",
          "muted",
        ),
      );
      if (model.output)
        panel.append(
          button(
            "Prepare a spend from this account",
            () => send(model.output.address, true),
            "primary",
          ),
        );
      else
        panel.append(
          text("Create and fund a receiving address before preparing a spend."),
        );
    }
    if (guideStep === 5) {
      panel.append(
        button(
          "Check saved receipts",
          async () => {
            await api("reconcile");
            await refresh();
          },
          "primary",
        ),
      );
      if (model.spend) {
        panel.append(
          text("Saved stealth submission: " + model.spend.state),
          el("code", model.spend.hash),
        );
        if (model.spend.state === "included")
          panel.append(
            text(
              "The saved result records a canonical receipt, successful frames, matching account code and the expected native transfer.",
              "evidence",
            ),
          );
      } else
        panel.append(
          text(
            "An ordinary funding transfer is not a completed stealth spend. A stealth submission will appear here after you approve one.",
          ),
        );
      panel.append(
        button("Open transaction history", () => {
          screen = "history";
          render();
        }),
      );
    }
  } else
    panel.append(
      text(
        "Create or unlock a wallet to try these steps with your own account. Reading this guide creates no keys and sends no transactions.",
      ),
      button(
        status.vaultExists ? "Back to unlock" : "Create or import a wallet",
        () => {
          screen = "home";
          render();
        },
        "primary",
      ),
    );
  if (balanceCheckedAt && w)
    panel.append(
      text(
        "Balances last checked at " +
          new Date(balanceCheckedAt).toLocaleTimeString() +
          ".",
        "muted",
      ),
    );
  panel.append(
    row(
      ...(guideStep > 0
        ? [button("Previous step", () => chooseStep(guideStep - 1))]
        : []),
      ...(guideStep < 5
        ? [button("Next step", () => chooseStep(guideStep + 1))]
        : []),
    ),
  );
  app.append(panel);
  const full = el("a", "Open this guide in a full tab");
  full.href = chrome.runtime.getURL("wallet.html") + "?view=learn";
  full.target = "_blank";
  full.rel = "noopener";
  app.append(full);
}
function faucet() {
  const w = status.wallet,
    link = el("a", "Open Hegota faucet ↗", "button-link primary");
  link.href = faucetURL(w.address);
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  app.append(
    card(
      "Get Hegota test ETH",
      text(
        "Your funding address is prefilled on the ethPandaOps faucet. Opening it shares this public address with the faucet, never your keys.",
      ),
      address(w.address),
      link,
    ),
  );
  const steps = el("ol", undefined, "faucet-steps");
  for (const line of [
    "Open the faucet and check the prefilled funding address.",
    "Start its browser mining session. Follow the faucet’s instructions until you can stop and claim.",
    "Complete the claim on the faucet, then return here and refresh your balance.",
  ])
    steps.append(el("li", line));
  app.append(
    card(
      "From faucet to wallet",
      steps,
      text(
        "Mining runs on the faucet page, not inside GHOST. The operator controls its limits and availability. Opening the page does not mean ETH has been claimed.",
        "muted",
      ),
      button(
        "Check funding balance",
        async () => {
          balances = await api("balances");
          balanceCheckedAt = Date.now();
          await refresh();
        },
        "primary",
      ),
      text(
        balances[w.address] !== undefined
          ? "Observed funding balance: " + shown(balances[w.address])
          : "Balance not checked in this session.",
        "balance-note",
      ),
      text("These funds are for trying Hegota, not Ethereum mainnet.", "muted"),
      button("Continue to the stealth walkthrough", () => {
        screen = "learn";
        guideStep = 1;
        render();
      }),
    ),
  );
}
function send(from, stealth, to = "") {
  shell(stealth ? "Spend from stealth account" : "Send ETH");
  const dest = field("Destination address", { value: to }),
    amount = field("Amount (ETH)", { placeholder: "0.001" }),
    fee = field("Maximum fee (ETH)", { value: "0.002" });
  const destHint = el("p", "", "dest-hint");
  destHint.setAttribute("role", "status");
  const checkDest = () => {
    const r = checkDestination(dest.input.value, status.wallet, from);
    destHint.textContent = r.text;
    destHint.dataset.level = r.level;
    dest.input.setAttribute("aria-invalid", String(r.level === "error"));
    return r;
  };
  dest.input.addEventListener("input", checkDest);
  if (to) checkDest();
  const recent = recentDestinations(status.wallet, from);
  const picks = el("div", undefined, "dest-recent");
  if (recent.length && !to) {
    picks.append(el("span", "Recent", "muted"));
    for (const r of recent) {
      const chip = button(
        r.label || r.address.slice(0, 6) + "…" + r.address.slice(-4),
        () => {
          dest.input.value = r.address;
          checkDest();
          amount.input.focus();
        },
        "quiet chip",
      );
      chip.title = r.address;
      chip.setAttribute(
        "aria-label",
        "Send to " + (r.label ? r.label + " " : "") + r.address,
      );
      picks.append(chip);
    }
  }
  app.append(
    card(
      stealth ? "Hegota frame transaction" : "Funding account transfer",
      address(from),
      dest.wrap,
      ...(picks.childElementCount ? [picks] : []),
      destHint,
      amount.wrap,
      ...(stealth ? [fee.wrap] : []),
      button(
        "Review transaction",
        async () => {
          const d = checkDest();
          if (d.level === "error" || d.level === "empty")
            throw Error(d.text || "Enter a destination address");
          const value = parseEther(amount.input.value);
          if (value <= 0n) throw Error("Enter an amount greater than zero");
          const review = stealth
            ? await api("prepareStealth", {
                address: from,
                destination: dest.input.value,
                amount: String(value),
                maxFee: String(parseEther(fee.input.value)),
              })
            : await api("prepareFunding", {
                from,
                to: dest.input.value,
                value: toHex(value),
                data: "0x",
                chainId: CHAIN_HEX,
              });
          reviewScreen(review);
        },
        "primary",
      ),
    ),
  );
}
function reviewFields(q) {
  const e = el("div");
  for (const [label, value] of [
    ["Website", q.origin],
    ["Account", q.from],
    ["Destination", q.to],
    ["Amount", q.value !== undefined ? eth(q.value) + " ETH" : null],
    ["Maximum fee", q.maxFee !== undefined ? eth(q.maxFee) + " ETH" : null],
    ["Nonce", q.nonce],
    ["Gas limit", q.gas],
    ["Expires", q.expires ? new Date(q.expires).toLocaleTimeString() : null],
  ])
    if (value !== null && value !== undefined)
      e.append(text(label, "muted"), el("code", String(value)));
  if (q.tokenCall)
    e.append(
      card(
        "Token action",
        text(q.tokenCall.function),
        address(q.tokenCall.address),
        text(q.tokenCall.amount + " raw token units"),
      ),
    );
  if (q.data && q.data !== "0x")
    e.append(
      text(
        "Contract calldata — verify the contract and requested action.",
        "warning",
      ),
      el("pre", q.data),
    );
  if (q.message) {
    e.append(
      text(
        q.kind === "typed"
          ? "Typed data — may grant asset permissions"
          : "Message bytes — signing may authorize a login or other action",
        "warning",
      ),
      el("pre", q.message),
    );
    if (q.kind === "message") {
      try {
        e.append(
          el(
            "pre",
            new TextDecoder().decode(
              Uint8Array.from(q.message.slice(2).match(/../g) ?? [], (x) =>
                parseInt(x, 16),
              ),
            ),
          ),
        );
      } catch {}
    }
  }
  if (
    q.kind === "transaction" &&
    status.wallet?.outputs.some(
      (o) => o.address.toLowerCase() === q.to?.toLowerCase(),
    )
  )
    e.append(
      text(
        "This practice funding transfer creates a public link between your funding account and this receiving address.",
        "privacy-note",
      ),
    );
  if (q.kind === "stealth" && q.frameSteps)
    e.append(
      renderFrames(q.frameSteps, "Actual prepared frames · not yet submitted"),
    );
  if (q.kind === "stealth")
    e.append(
      text(SPEND_DISCLOSURE, "privacy-note"),
      text(
        "Unsigned plan prepared. Approval signs, preflights and submits this exact plan. Signed payment data stays inside the wallet until you approve. Inclusion will be checked separately.",
        "muted",
      ),
    );
  return e;
}
function reviewScreen(q) {
  shell("Review & approve");
  app.append(
    card(
      "Hegota transaction",
      reviewFields(q),
      row(
        button("Reject", async () => {
          await api("cancel", q.id);
          await refresh();
        }),
        button(
          "Approve transaction",
          async () => {
            const hash = await api("approve", q.id);
            screen = "history";
            await refresh();
            message("Submitted: " + hash);
          },
          "primary",
        ),
      ),
    ),
  );
}
async function approvalScreen() {
  const p = await api("getApproval", approval);
  app.append(
    card(
      p.connect ? "Connect website" : "Approve website request",
      text(p.origin, "origin"),
      p.connect
        ? text(
            "Allow this website to see your funding address and request approvals. It cannot read your recovery phrase or stealth identity.",
          )
        : reviewFields(p.review),
      row(
        button("Reject request", async () => {
          try {
            await api("finish", approval, false);
          } catch {}
          shell("Request rejected");
          app.append(text("You can close this tab."));
        }),
        button(
          p.connect ? "Connect website" : "Approve request",
          async () => {
            await api("finish", approval, true);
            shell("Request approved");
            app.append(
              text("You can return to the website and close this tab."),
            );
          },
          "primary",
        ),
      ),
    ),
  );
}
function backup() {
  const pw = field("Re-enter password to show recovery phrase", {
    type: "password",
  });
  const phrase = el("pre");
  phrase.id = "recovery-phrase";
  app.append(
    card(
      "Save your recovery material",
      text(
        "The encrypted backup restores receiving envelopes, signing usage and transaction history. Save a fresh copy after receiving or spending. Your recovery phrase restores the funding account and stealth identity; it cannot recreate every unpublished payment envelope.",
      ),
      button(
        "Download encrypted backup",
        async () => download("ghost-wallet-backup.json", await api("backup")),
        "primary",
      ),
      pw.wrap,
      button("Show recovery phrase", async () => {
        phrase.textContent = await api("reveal", pw.input.value);
        pw.input.value = "";
        revealTimer = setTimeout(() => {
          phrase.textContent = "";
        }, 60000);
      }),
      phrase,
    ),
  );
  const reset = field("Password to erase this device", { type: "password" }),
    yes = el("input");
  yes.type = "checkbox";
  const ack = el("label", undefined, "check");
  ack.append(
    yes,
    el(
      "span",
      "I saved my backup. Erase this device’s wallet and website permissions.",
    ),
  );
  app.append(
    card(
      "Reset this device",
      reset.wrap,
      ack,
      button(
        "Erase local wallet",
        async () => {
          if (!yes.checked) throw Error("Confirm that you saved your backup");
          await api("reset", reset.input.value);
          balances = {};
          selectedOutput = null;
          lastScan = null;
          balanceCheckedAt = null;
          screen = "home";
          await refresh();
        },
        "danger",
      ),
    ),
  );
}
function history() {
  if (!status.wallet.history.length) {
    const empty = card(
      "No activity yet",
      text(
        "Funding transfers, stealth spends and website transactions you approve appear here, with their inclusion status and explorer links.",
        "muted",
      ),
    );
    empty.classList.add("empty-state");
    app.append(empty);
    return;
  }
  app.append(
    button(
      "Check transaction inclusion",
      async () => {
        await api("reconcile");
        await refresh();
      },
      "primary",
    ),
    text(
      "Inclusion is separate from finality. Unknown submissions stay blocked from automatic retry until reconciled.",
      "muted",
    ),
  );
  app.append(
    row(
      button(
        "Export CSV",
        () => {
          downloadText(
            "ghost-transactions.csv",
            historyCsv(status.wallet.history, status.wallet.labels, EXPLORER),
            "text/csv",
          );
          message(
            "Exported " +
              status.wallet.history.length +
              " transactions with your labels. The file is not encrypted.",
          );
        },
        "quiet",
      ),
    ),
  );
  const labelOf = (a) => status.wallet.labels?.[String(a).toLowerCase()];
  for (const h of status.wallet.history) {
    const link = el("a", h.hash);
    link.href = EXPLORER + "/tx/" + h.hash;
    link.target = "_blank";
    link.rel = "noreferrer";
    app.append(
      card(
        h.state.toUpperCase(),
        text(
          h.kind === "stealth"
            ? "Stealth frame payment"
            : "Funding account transaction",
        ),
        text(shown(h.value)),
        ...(labelOf(h.from) ? [text("From " + labelOf(h.from), "muted")] : []),
        ...(labelOf(h.to) ? [text("To " + labelOf(h.to), "muted")] : []),
        address(h.to),
        link,
        ...(h.kind === "stealth" && h.frameSteps
          ? [renderFrames(h.frameSteps, "Frames in the saved transaction")]
          : []),
        ...(h.kind === "stealth" && h.state === "included"
          ? [
              text(
                "Canonical receipt, planned frames, account code and expected native transfer verified. Inclusion is not finality.",
                "evidence",
              ),
            ]
          : []),
        ...(h.error ? [text(h.error, "warning")] : []),
      ),
    );
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearTimeout(revealTimer);
    document.querySelector("#recovery-phrase")?.replaceChildren();
  }
});
setInterval(async () => {
  if (busy || document.hidden) return;
  try {
    const next = await api("status");
    if (next.locked && !status?.locked) {
      status = next;
      await render();
    }
  } catch {}
}, 10000);
refresh().catch((e) => message(e.message));
