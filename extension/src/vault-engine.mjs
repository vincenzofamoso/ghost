import { cleanLabel, validLabels } from "./labels.mjs";
import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { mnemonicToAccount } from "viem/accounts";
import {
  getAddress,
  toHex,
  keccak256,
  isAddress,
  decodeEventLog,
  parseAbi,
  decodeFunctionData,
} from "viem";
import {
  identity,
  publicIdentity,
  generateOutput,
  scanOutput,
  signPlan,
  destroy,
  EXPERIMENTAL_SCHEME,
} from "./core/stealth.mjs";
import {
  ACCOUNT_VERSION,
  FACTORY,
  FACTORY_CODE_HASH,
} from "./core/account.mjs";
import { makePlan } from "./core/frames.mjs";
import { needsKdfUpgrade, seal, unseal } from "./core/vault.mjs";
import { GHOST_PROFILE, backupProfile } from "./core/interop-profiles.mjs";
import {
  rpcClient,
  assertDevnet,
  outputState,
  preflight,
  inspectSpend,
  ANNOUNCER,
} from "./core/network.mjs";
import { normalizeTransaction, quantity, fail } from "./policy.mjs";
import { CHAIN_ID, RPC_URL, REVIEW_MS, MAX_FEE } from "./config.mjs";
import { frameSteps } from "./journey.mjs";
import { RailgunController } from "./railgun-controller.mjs";

const SCHEMA = "ghost/extension-wallet/v1";
// Chunks are fetched concurrently but applied in block order, and the
// cursor only advances over a contiguous run of successful chunks.
export const SCAN_CHUNK = 2048n,
  SCAN_CHUNKS_PER_CALL = 24,
  SCAN_PARALLEL = 6;
const announcerAbi = parseAbi([
  "event Announcement(uint256 indexed schemeId,address indexed stealthAddress,address indexed caller,bytes ephemeralPubKey,bytes metadata)",
]);
const tokenAbi = parseAbi([
  "function approve(address spender,uint256 amount) returns(bool)",
  "function transfer(address to,uint256 amount) returns(bool)",
]);
export class VaultEngine {
  constructor({
    persist,
    rpc = rpcClient(RPC_URL),
    clock = () => Date.now(),
  } = {}) {
    this.persist = persist;
    this.rpc = rpc;
    this.clock = clock;
    this.reviews = new Map();
    this.railgunController = new RailgunController({
      rpc: this.rpc,
      clock: this.clock,
      context: () => (this.locked() ? null : this.payload),
      save: () => this.save(),
      factory: async (options) =>
        Reflect.get(
          await import("./railgun-sdk.mjs"),
          "createRailgunSession",
        )(options),
      prepareFunding: (tx) =>
        this.prepareFunding(
          { ...tx, value: toHex(tx.value) },
          "RAILGUN shield",
        ),
      approveFunding: (id) => this.approve(id),
      cancelFunding: (id) => this.cancel(id),
    });
  }
  locked() {
    return !this.owner;
  }
  requireOpen() {
    if (this.locked()) fail("Unlock GHOST first", 4100);
  }
  async load(payload, password) {
    backupProfile(payload);
    if (
      payload.schema !== SCHEMA ||
      payload.accountVersion !== ACCOUNT_VERSION ||
      !validateMnemonic(payload.mnemonic, wordlist) ||
      ![1, 2].includes(payload.mode) ||
      !Array.isArray(payload.outputs) ||
      payload.outputs.length > 100 ||
      !Number.isSafeInteger(payload.signatures) ||
      payload.signatures < 0 ||
      payload.signatures > 100 ||
      !Array.isArray(payload.history) ||
      payload.history.length > 100 ||
      (payload.scanCursor !== undefined &&
        !/^\d{1,15}$/.test(String(payload.scanCursor)))
    )
      fail("Unsupported or malformed wallet backup");
    const backupChain = payload.chainId ?? 705632405;
    if (backupChain !== CHAIN_ID)
      fail("This backup belongs to a different wallet network");
    payload.chainId = backupChain;
    payload.profile = GHOST_PROFILE;
    if (
      !validLabels(
        payload.labels,
        payload.outputs.map((e) => String(e?.stealthAddress ?? "")),
      )
    )
      fail("Unsupported or malformed wallet backup");
    for (const h of payload.history)
      if (
        !h ||
        !["transaction", "stealth"].includes(h.kind) ||
        !/^0x[0-9a-f]{64}$/i.test(h.hash) ||
        !isAddress(h.from) ||
        !isAddress(h.to) ||
        ![
          "submitting",
          "unknown",
          "submitted",
          "included",
          "failed",
          "rejected",
        ].includes(h.state) ||
        !/^\d{1,30}$/.test(h.value) ||
        !/^\d{1,30}$/.test(h.maxFee) ||
        !/^\d{1,15}$/.test(h.nonce) ||
        !Number.isSafeInteger(h.createdAt) ||
        (h.kind === "stealth" &&
          (!Number.isInteger(h.frameCount) ||
            h.frameCount < 1 ||
            h.frameCount > 5 ||
            !/^0x[0-9a-f]+$/i.test(h.runtime)))
      )
        fail("Invalid transaction journal in backup");
    if (payload.railgun) {
      const r = payload.railgun;
      if (
        !/^[0-9a-f]{64}$/i.test(r.encryptionKey ?? "") ||
        typeof r.walletID !== "string" ||
        r.walletID.length > 256 ||
        !/^0zk[0-9a-z]{30,200}$/i.test(r.address ?? "") ||
        !Array.isArray(r.history) ||
        r.history.length > 100
      )
        fail("Invalid private balance backup");
      for (const h of r.history) {
        if (
          !h ||
          typeof h.id !== "string" ||
          !["shield", "unshield"].includes(h.kind) ||
          ![
            "proving",
            "submitting",
            "submitted",
            "unknown",
            "included",
            "failed",
          ].includes(h.state) ||
          !/^\d{1,30}$/.test(h.amount) ||
          !/^\d{1,30}$/.test(h.fee) ||
          (h.hash !== null && !/^0x[0-9a-f]{64}$/i.test(h.hash)) ||
          (h.kind === "unshield" && !isAddress(h.destination))
        )
          fail("Invalid private balance history");
        if (h.state === "proving") h.state = "failed";
        if (h.state === "submitting") h.state = "unknown";
      }
    }
    const account = mnemonicToAccount(payload.mnemonic),
      child = mnemonicToAccount(payload.mnemonic, {
        addressIndex: 1,
      }).getHdKey();
    const seed = child.privateKey.slice();
    let owner;
    try {
      owner = await identity(seed, payload.mode);
    } finally {
      seed.fill(0);
      child.wipePrivateData?.();
    }
    const outputs = payload.outputs.map((e) => scanOutput(owner, e));
    if (outputs.some((x) => !x)) {
      destroy(owner);
      fail("Backup contains an incompatible receiving address");
    }
    this.lock();
    this.owner = owner;
    this.account = account;
    this.payload = payload;
    this.password = password;
  }
  async create(password, mnemonic = null, mode = 1) {
    if (password.length < 12 || password.length > 256)
      fail("Use a password of 12–256 characters");
    const phrase = (mnemonic ?? generateMnemonic(wordlist, 256))
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    await this.load(
      {
        schema: SCHEMA,
        accountVersion: ACCOUNT_VERSION,
        profile: GHOST_PROFILE,
        chainId: CHAIN_ID,
        mnemonic: phrase,
        mode,
        outputs: [],
        signatures: 0,
        history: [],
      },
      password,
    );
    if (!mnemonic)
      try {
        // A freshly generated identity cannot have earlier payments.
        this.payload.scanCursor = String(
          BigInt(await this.rpc("eth_blockNumber")),
        );
      } catch {}
    try {
      await this.save();
    } catch (e) {
      this.lock();
      throw e;
    }
    return this.summary();
  }
  async unlock(envelope, password) {
    await this.load(await unseal(envelope, password), password);
    // Re-seal vaults from older releases with the current KDF strength.
    // A failed upgrade leaves the readable legacy vault in place.
    let kdfUpgraded = false;
    if (needsKdfUpgrade(envelope))
      try {
        await this.save();
        kdfUpgraded = true;
      } catch {}
    return { ...this.summary(), kdfUpgraded };
  }
  lock() {
    this.railgunController.close().catch(() => {});
    destroy(this.owner);
    this.owner = null;
    this.account = null;
    this.payload = null;
    this.password = null;
    this.reviews.clear();
    return true;
  }
  railgunStatus() {
    return this.railgunController.status();
  }
  async railgunConnect() {
    this.requireOpen();
    return this.railgunController.connect();
  }
  async railgunSync() {
    this.requireOpen();
    return this.railgunController.sync();
  }
  async railgunPrepare(input) {
    this.requireOpen();
    return this.railgunController.prepare(input);
  }
  async railgunApprove(id) {
    this.requireOpen();
    return this.railgunController.approve(id);
  }
  railgunCancel(id) {
    this.requireOpen();
    return this.railgunController.cancel(id);
  }
  async railgunReconcile(id, hash) {
    this.requireOpen();
    return this.railgunController.reconcile(id, hash);
  }
  async save() {
    this.requireOpen();
    const encrypted = await seal(this.payload, this.password);
    await this.persist(encrypted);
    return encrypted;
  }
  summary() {
    this.requireOpen();
    return {
      address: this.account.address,
      ...publicIdentity(this.owner),
      outputs: this.payload.outputs.map((e) => ({
        address: e.stealthAddress,
        envelope: e,
      })),
      history: this.payload.history.map(({ raw, ...x }) => x),
      signatures: this.payload.signatures,
      scannedTo: this.payload.scanCursor ?? null,
      labels: { ...(this.payload.labels ?? {}) },
    };
  }
  async verifyPassword(password, envelope) {
    this.requireOpen();
    const p = await unseal(envelope, password);
    if (p.mnemonic !== this.payload.mnemonic) fail("Wallet changed");
    return true;
  }
  async reveal(password, envelope) {
    this.requireOpen();
    const p = await unseal(envelope, password);
    if (p.mnemonic !== this.payload.mnemonic) fail("Wallet changed");
    return p.mnemonic;
  }
  async generate() {
    this.requireOpen();
    if (this.payload.outputs.length >= 100)
      fail("Receiving address limit reached");
    const o = generateOutput(this.owner.meta),
      previous = this.payload.outputs.slice();
    this.payload.outputs.push(o.envelope);
    await this.saveOutputs(previous);
    return { address: o.address, envelope: o.envelope };
  }
  async importEnvelope(envelope) {
    this.requireOpen();
    const o = scanOutput(this.owner, envelope);
    if (!o) fail("Payment envelope does not belong to this wallet");
    if (!this.payload.outputs.some((e) => e.stealthAddress === o.address)) {
      if (this.payload.outputs.length >= 100)
        fail("Receiving address limit reached");
      const previous = this.payload.outputs.slice();
      this.payload.outputs.push(o.envelope);
      await this.saveOutputs(previous);
    }
    return { address: o.address, envelope: o.envelope };
  }
  async scan() {
    this.requireOpen();
    await assertDevnet(this.rpc);
    const head = BigInt(await this.rpc("eth_blockNumber"));
    const cursor =
      this.payload.scanCursor === undefined
        ? -1n
        : BigInt(this.payload.scanCursor);
    // Resume after the last scanned block; imported or older wallets start at genesis.
    let start = cursor + 1n > head + 1n ? head + 1n : cursor + 1n;
    const from = start,
      topic = keccak256(
        new TextEncoder().encode(
          "Announcement(uint256,address,address,bytes,bytes)",
        ),
      );
    let found = 0;
    const previous = this.payload.outputs.slice(),
      previousCursor = this.payload.scanCursor;
    const ranges = [];
    for (
      let s = start;
      ranges.length < SCAN_CHUNKS_PER_CALL && s <= head;
      s += SCAN_CHUNK
    )
      ranges.push([s, s + SCAN_CHUNK - 1n > head ? head : s + SCAN_CHUNK - 1n]);
    const fetchChunk = async ([a, b]) => {
      const logs = await this.rpc("eth_getLogs", [
        {
          address: ANNOUNCER,
          fromBlock: toHex(a),
          toBlock: toHex(b),
          topics: [topic, toHex(EXPERIMENTAL_SCHEME, { size: 32 })],
        },
      ]);
      if (!Array.isArray(logs) || logs.length > 1000)
        fail("Announcement response is too large");
      return logs;
    };
    const results = [];
    for (let i = 0; i < ranges.length; i += SCAN_PARALLEL) {
      const batch = await Promise.allSettled(
        ranges.slice(i, i + SCAN_PARALLEL).map(fetchChunk),
      );
      results.push(...batch);
      if (batch.some((r) => r.status === "rejected")) break;
    }
    for (let i = 0; i < results.length; i++) {
      if (results[i].status === "rejected") {
        if (i === 0) throw results[i].reason;
        break;
      }
      const end = ranges[i][1],
        logs = results[i].value;
      for (const log of logs) {
        try {
          const { args } = decodeEventLog({ abi: announcerAbi, ...log });
          const e = {
            schema: "ghost/announcement/v1",
            accountVersion: ACCOUNT_VERSION,
            chainId: CHAIN_ID,
            schemeId: String(args.schemeId),
            stealthAddress: args.stealthAddress,
            ephemeralPubKey: args.ephemeralPubKey,
            metadata: args.metadata,
          };
          if (
            scanOutput(this.owner, e) &&
            !this.payload.outputs.some(
              (x) => x.stealthAddress === e.stealthAddress,
            ) &&
            this.payload.outputs.length < 100
          ) {
            this.payload.outputs.push(e);
            found++;
          }
        } catch {}
      }
      start = end + 1n;
    }
    const scannedTo = start - 1n;
    if (scannedTo !== cursor) {
      this.payload.scanCursor = String(scannedTo);
      try {
        await this.save();
      } catch (e) {
        this.payload.outputs = previous;
        this.payload.scanCursor = previousCursor;
        throw e;
      }
    }
    return {
      found,
      from: String(from > scannedTo ? scannedTo : from),
      to: String(scannedTo),
      head: String(head),
      done: start > head,
    };
  }
  async setLabel(address, value) {
    this.requireOpen();
    const key = String(address).toLowerCase();
    if (
      !this.payload.outputs.some(
        (e) => String(e.stealthAddress).toLowerCase() === key,
      )
    )
      fail("Labels can only be set on your receiving accounts");
    const label = cleanLabel(value),
      previous = this.payload.labels;
    const next = { ...(previous ?? {}) };
    if (label) next[key] = label;
    else delete next[key];
    this.payload.labels = next;
    try {
      await this.save();
    } catch (e) {
      this.payload.labels = previous;
      if (previous === undefined) delete this.payload.labels;
      throw e;
    }
    return label;
  }
  async saveOutputs(previous) {
    try {
      await this.save();
    } catch (e) {
      this.payload.outputs = previous;
      throw e;
    }
  }
  async balances() {
    this.requireOpen();
    await assertDevnet(this.rpc);
    const addresses = [
      this.account.address,
      ...this.payload.outputs.map((e) => e.stealthAddress),
    ];
    const balances = {};
    for (const address of addresses)
      balances[address] = String(
        BigInt(await this.rpc("eth_getBalance", [address, "pending"])),
      );
    return balances;
  }
  review(data) {
    for (const [id, q] of this.reviews)
      if (q.expires <= this.clock()) this.reviews.delete(id);
    if (this.reviews.size >= 12) fail("Too many pending approvals");
    const id = crypto.randomUUID();
    const q = { id, expires: this.clock() + REVIEW_MS, ...data };
    this.reviews.set(id, q);
    return this.publicReview(q);
  }
  publicReview(q) {
    const { signed, typed, plan, ...publicData } = q;
    return publicData;
  }
  async prepareFunding(input, origin = "Wallet") {
    this.requireOpen();
    const tx = normalizeTransaction(input, this.account.address);
    await assertDevnet(this.rpc);
    const request = {
      from: tx.from,
      to: tx.to,
      value: toHex(tx.value),
      data: tx.data,
    };
    await this.rpc("eth_call", [request, "pending"]);
    const estimate = BigInt(await this.rpc("eth_estimateGas", [request]));
    if (estimate <= 0n || estimate > 1000000n) fail("Unexpected gas estimate");
    const gas = tx.requestedGas ?? (estimate * 120n + 99n) / 100n;
    if (gas < estimate || gas > 1000000n)
      fail("Requested gas is outside the safe estimate");
    const price = BigInt(await this.rpc("eth_gasPrice"));
    if (price <= 0n) fail("Invalid gas price");
    const priority = tx.requestedPriority ?? price / 10n;
    const maxFeePerGas = tx.requestedMaxFee ?? price * 2n + priority;
    if (
      maxFeePerGas < price ||
      priority > maxFeePerGas ||
      priority < 0n ||
      maxFeePerGas * gas > MAX_FEE
    )
      fail("Gas fee exceeds wallet limits");
    const nonce = BigInt(
        await this.rpc("eth_getTransactionCount", [tx.from, "pending"]),
      ),
      balance = BigInt(await this.rpc("eth_getBalance", [tx.from, "pending"]));
    if (nonce > BigInt(Number.MAX_SAFE_INTEGER))
      fail("Nonce exceeds wallet limits");
    if (balance < tx.value + gas * maxFeePerGas)
      fail("Insufficient ETH for the amount and maximum fee");
    let tokenCall = null;
    try {
      const d = decodeFunctionData({ abi: tokenAbi, data: tx.data });
      tokenCall = {
        function: d.functionName,
        address: d.args[0],
        amount: String(d.args[1]),
      };
    } catch {}
    return this.review({
      kind: "transaction",
      origin,
      from: tx.from,
      to: tx.to,
      value: String(tx.value),
      data: tx.data,
      gas: String(gas),
      maxFeePerGas: String(maxFeePerGas),
      maxPriorityFeePerGas: String(priority),
      maxFee: String(gas * maxFeePerGas),
      nonce: String(nonce),
      tokenCall,
    });
  }
  async prepareStealth(
    { address, destination, amount, maxFee },
    origin = "Wallet",
  ) {
    this.requireOpen();
    const envelope = this.payload.outputs.find(
      (e) => e.stealthAddress.toLowerCase() === String(address).toLowerCase(),
    );
    const o = envelope && scanOutput(this.owner, envelope);
    if (!o) fail("Owned receiving address required");
    const state = await outputState(this.rpc, o.address);
    if (
      state.code !== "0x" &&
      state.code.toLowerCase() !== o.runtime.toLowerCase()
    )
      fail("Receiving account code changed");
    if (
      keccak256(await this.rpc("eth_getCode", [FACTORY, "latest"])) !==
      FACTORY_CODE_HASH
    )
      fail("Hegota account factory could not be verified");
    const tx = makePlan(o, {
      destination,
      amount: BigInt(amount),
      maxFee: BigInt(maxFee),
      nonce: state.nonce,
      deployed: state.code !== "0x",
    });
    if (BigInt(amount) + BigInt(maxFee) > state.balance)
      fail("Insufficient ETH for the spend and maximum fee");
    if (this.payload.signatures >= 100) fail("Identity signing limit reached");
    return this.review({
      kind: "stealth",
      origin,
      from: o.address,
      to: getAddress(destination),
      value: String(amount),
      maxFee: String(maxFee),
      nonce: String(state.nonce),
      frameCount: tx.frames.length,
      frameSteps: frameSteps(tx),
      runtime: o.runtime,
      plan: tx,
    });
  }
  prepareMessage(method, params, origin) {
    this.requireOpen();
    if (!Array.isArray(params) || params.length !== 2)
      fail("Invalid signing parameters");
    const account = method === "personal_sign" ? params[1] : params[0];
    if (!isAddress(account) || getAddress(account) !== this.account.address)
      fail("Account is not permitted", 4100);
    if (method === "personal_sign") {
      const message = params[0];
      if (
        typeof message !== "string" ||
        !/^0x(?:[0-9a-f]{2})*$/i.test(message) ||
        message.length > 32770
      )
        fail("Invalid message");
      return this.review({
        kind: "message",
        origin,
        from: this.account.address,
        message,
      });
    }
    let typed;
    try {
      typed =
        typeof params[1] === "string"
          ? JSON.parse(params[1])
          : structuredClone(params[1]);
    } catch {
      fail("Invalid typed data");
    }
    if (
      !typed ||
      typeof typed !== "object" ||
      !typed.types ||
      typeof typed.primaryType !== "string" ||
      !typed.message ||
      JSON.stringify(typed).length > 32000
    )
      fail("Invalid typed data");
    if (
      typed.domain?.chainId !== undefined &&
      BigInt(typed.domain.chainId) !== BigInt(CHAIN_ID)
    )
      fail("Typed data uses a different chain", 4902);
    return this.review({
      kind: "typed",
      origin,
      from: this.account.address,
      message: JSON.stringify(typed, null, 2),
      typed,
    });
  }
  cancel(id) {
    this.reviews.delete(id);
    return true;
  }
  async approve(id) {
    this.requireOpen();
    const q = this.reviews.get(id);
    this.reviews.delete(id);
    if (!q || q.expires <= this.clock())
      fail("Approval expired; prepare again", 4001);
    if (q.kind === "message")
      return this.account.signMessage({ message: { raw: q.message } });
    if (q.kind === "typed") {
      const { EIP712Domain, ...types } = q.typed.types;
      return this.account.signTypedData({ ...q.typed, types });
    }
    await assertDevnet(this.rpc);
    const pending = this.payload.history.find(
      (h) =>
        h.from === q.from &&
        ["submitting", "unknown", "submitted"].includes(h.state),
    );
    if (pending)
      fail("A transaction from this account needs reconciliation first");
    if (
      BigInt(await this.rpc("eth_getTransactionCount", [q.from, "pending"])) !==
      BigInt(q.nonce)
    )
      fail("Nonce changed; prepare again");
    if (
      BigInt(await this.rpc("eth_getBalance", [q.from, "pending"])) <
      BigInt(q.value) + BigInt(q.maxFee)
    )
      fail("Balance changed; prepare again");
    let raw, hash, signed;
    if (q.kind === "stealth") {
      const envelope = this.payload.outputs.find(
          (e) => e.stealthAddress.toLowerCase() === q.from.toLowerCase(),
        ),
        output = envelope && scanOutput(this.owner, envelope);
      if (!output) fail("Owned receiving address required");
      const code = await this.rpc("eth_getCode", [q.from, "latest"]),
        needsCreate = q.plan.frames.some((f) => f.mode === 0);
      if (
        needsCreate
          ? code !== "0x"
          : code.toLowerCase() !== q.runtime.toLowerCase()
      )
        fail("Receiving account deployment changed; prepare again");
      if (
        keccak256(await this.rpc("eth_getCode", [FACTORY, "latest"])) !==
        FACTORY_CODE_HASH
      )
        fail("Hegota account factory could not be verified");
      if (this.payload.signatures >= 100)
        fail("Identity signing limit reached");
      this.payload.signatures++;
      await this.save();
      signed = await signPlan(this.owner, output, q.plan);
      raw = signed.raw;
      hash = signed.hash;
    } else {
      if (BigInt(await this.rpc("eth_gasPrice")) > BigInt(q.maxFeePerGas))
        fail("Gas price increased; prepare again");
      await this.rpc("eth_call", [
        {
          from: q.from,
          to: q.to,
          data: q.data,
          value: toHex(BigInt(q.value)),
          gas: toHex(BigInt(q.gas)),
        },
        "pending",
      ]);
      raw = await this.account.signTransaction({
        chainId: CHAIN_ID,
        type: "eip1559",
        to: q.to,
        data: q.data,
        value: BigInt(q.value),
        gas: BigInt(q.gas),
        maxFeePerGas: BigInt(q.maxFeePerGas),
        maxPriorityFeePerGas: BigInt(q.maxPriorityFeePerGas),
        nonce: Number(q.nonce),
      });
      hash = keccak256(raw);
    }
    const entry = {
      id: crypto.randomUUID(),
      kind: q.kind,
      hash,
      from: q.from,
      to: q.to,
      value: q.value,
      maxFee: q.maxFee,
      nonce: q.nonce,
      reviewId: q.id,
      state: "submitting",
      createdAt: this.clock(),
      ...(q.kind === "stealth"
        ? {
            frameCount: q.frameCount,
            frameSteps: q.frameSteps,
            runtime: q.runtime,
          }
        : {}),
    };
    if (this.payload.history.length >= 100) {
      const i = this.payload.history.findIndex(
        (h) => !["submitting", "unknown", "submitted"].includes(h.state),
      );
      if (i < 0) fail("Transaction history requires reconciliation");
      this.payload.history.splice(i, 1);
    }
    this.payload.history.unshift(entry);
    await this.save();
    try {
      if (signed) await preflight(this.rpc, signed.tx);
      const sent = await this.rpc("eth_sendRawTransaction", [raw]);
      if (String(sent).toLowerCase() !== hash.toLowerCase())
        throw Error("RPC hash mismatch");
      entry.state = "submitted";
    } catch {
      entry.state = "unknown";
      entry.error = "Submission outcome unknown; check the saved hash";
      await this.save();
      fail(entry.error + " " + hash, 4900);
    }
    await this.save();
    return hash;
  }
  async reconcile() {
    this.requireOpen();
    await assertDevnet(this.rpc);
    for (const entry of this.payload.history.filter((h) =>
      ["submitting", "unknown", "submitted"].includes(h.state),
    )) {
      if (entry.kind === "stealth") {
        const { receipt, result } = await inspectSpend(this.rpc, {
          hash: entry.hash,
          sender: entry.from,
          destination: entry.to,
          amount: BigInt(entry.value),
          frameCount: entry.frameCount,
          runtime: entry.runtime,
        });
        if (
          (result.state === "failed" || result.paymentVerified) &&
          (await this.canonical(receipt, entry.hash))
        )
          entry.state = result.state === "failed" ? "failed" : "included";
      } else {
        const r = await this.rpc("eth_getTransactionReceipt", [entry.hash]);
        if (!r) continue;
        if (
          r.transactionHash?.toLowerCase() !== entry.hash.toLowerCase() ||
          !["0x0", "0x1"].includes(r.status)
        )
          fail("Unexpected transaction receipt");
        const block = await this.rpc("eth_getBlockByNumber", [
          r.blockNumber,
          false,
        ]);
        if (block?.hash?.toLowerCase() !== r.blockHash?.toLowerCase()) continue;
        entry.state = r.status === "0x1" ? "included" : "failed";
      }
    }
    await this.save();
    return this.summary().history;
  }
  async canonical(receipt, hash) {
    if (
      receipt?.transactionHash?.toLowerCase() !== hash.toLowerCase() ||
      !/^0x[0-9a-f]{64}$/i.test(receipt.blockHash ?? "") ||
      !/^0x[0-9a-f]+$/i.test(receipt.blockNumber ?? "")
    )
      fail("Unexpected transaction receipt");
    const block = await this.rpc("eth_getBlockByNumber", [
      receipt.blockNumber,
      false,
    ]);
    return block?.hash?.toLowerCase() === receipt.blockHash.toLowerCase();
  }
}
