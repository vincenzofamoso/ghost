import { keccak256, toHex } from "viem";
import {
  railgunAvailability,
  requireRailgunProfile,
  verifyRailgunDeployment,
  railgunAmount,
  ownedRailgunDestination,
  validateRailgunTransaction,
  RAILGUN_REVIEW_MS,
} from "./railgun-policy.mjs";
import { CHAIN_ID, MAX_VALUE, MAX_FEE } from "./config.mjs";

export class RailgunController {
  constructor({
    rpc,
    factory,
    context,
    save,
    prepareFunding,
    approveFunding,
    cancelFunding,
    deployments,
    chainId = CHAIN_ID,
    clock = () => Date.now(),
  }) {
    Object.assign(this, {
      rpc,
      factory,
      context,
      save,
      prepareFunding,
      approveFunding,
      cancelFunding,
      deployments,
      chainId,
      clock,
    });
    this.reviews = new Map();
    this.session = null;
    this.progress = null;
    this.epoch = 0;
  }
  status() {
    const availability = railgunAvailability(this.chainId, this.deployments);
    const state = this.context()?.railgun;
    return {
      ...availability,
      connected: !!this.session,
      address: this.session ? (state?.address ?? null) : null,
      balance: this.session?.snapshot?.() ?? null,
      progress: this.progress,
      history: (state?.history ?? []).map(({ dataHash, ...h }) => h),
    };
  }
  async verified() {
    const profile = requireRailgunProfile(this.chainId, this.deployments);
    await verifyRailgunDeployment(profile, this.rpc);
    return profile;
  }
  async connect() {
    const epoch = this.epoch;
    const profile = await this.verified();
    if (this.session) return this.status();
    const context = this.context();
    if (!context?.mnemonic) throw Error("Unlock GHOST first");
    const session = await this.factory({
      profile,
      mnemonic: context.mnemonic,
      record: context.railgun,
      persist: async (record) => {
        const previous = context.railgun;
        context.railgun = { ...record, history: previous?.history ?? [] };
        try {
          await this.save();
        } catch (e) {
          context.railgun = previous;
          throw e;
        }
      },
    });
    if (this.epoch !== epoch || this.context() !== context) {
      await session.close();
      throw Error("Wallet locked during private balance setup");
    }
    this.session = session;
    return this.status();
  }
  async sync() {
    await this.verified();
    if (!this.session) throw Error("Connect the private balance first");
    await this.session.sync();
    return this.status();
  }
  async prepare({ kind, amount, destination, maxFee }) {
    const profile = await this.verified();
    if (!this.session) throw Error("Connect the private balance first");
    const context = this.context();
    if (
      context.railgun.history.some((h) =>
        ["submitting", "unknown", "submitted"].includes(h.state),
      )
    )
      throw Error(
        "Reconcile the pending RAILGUN submission before preparing another",
      );
    if (!["shield", "unshield"].includes(kind))
      throw Error("Unknown private balance action");
    const value = railgunAmount(amount, MAX_VALUE);
    const feeLimit = railgunAmount(maxFee, MAX_FEE);
    for (const q of this.reviews.values())
      if (q.expires > this.clock())
        throw Error("Finish or cancel the existing private balance review");
    let funding, quote, to;
    if (kind === "shield") {
      const tx = validateRailgunTransaction(
        await this.session.shield(value),
        profile,
        { kind, amount: value },
      );
      funding = await this.prepareFunding(tx);
      if (BigInt(funding.maxFee) > feeLimit) {
        this.cancelFunding(funding.id);
        throw Error("Shield fee exceeds the selected budget");
      }
    } else {
      to = ownedRailgunDestination(destination, context.outputs);
      quote = await this.session.quote(value, to);
      if (quote.fee <= 0n || quote.fee > feeLimit)
        throw Error("Broadcaster fee exceeds the selected budget");
      if (quote.expires <= this.clock() + 15_000)
        throw Error("Broadcaster quote expires too soon");
    }
    const q = {
      id: crypto.randomUUID(),
      kind,
      amount: String(value),
      destination: to ?? null,
      maxFee: String(feeLimit),
      fee: String(quote?.fee ?? funding.maxFee),
      funding,
      quote,
      expires: Math.min(
        this.clock() + RAILGUN_REVIEW_MS,
        quote?.expires ?? Infinity,
      ),
    };
    this.reviews.set(q.id, q);
    return this.publicReview(q);
  }
  publicReview(q) {
    const { funding, quote, ...review } = q;
    return {
      ...review,
      chainId: this.chainId,
      gasPayer: q.kind === "shield" ? "Funding account" : "RAILGUN broadcaster",
    };
  }
  cancel(id) {
    const q = this.reviews.get(id);
    if (q?.funding) this.cancelFunding(q.funding.id);
    this.reviews.delete(id);
    return true;
  }
  async approve(id) {
    const q = this.reviews.get(id);
    this.reviews.delete(id);
    if (!q || q.expires <= this.clock())
      throw Error("Private balance review expired");
    const profile = await this.verified();
    const context = this.context();
    if (!context?.railgun || !this.session)
      throw Error("Unlock and connect GHOST first");
    const session = this.session;
    if (
      context.railgun.history.some((h) =>
        ["submitting", "unknown", "submitted"].includes(h.state),
      )
    )
      throw Error("A RAILGUN submission is still pending");
    const h = {
      id: q.id,
      kind: q.kind,
      amount: q.amount,
      destination: q.destination,
      fee: q.fee,
      state: "proving",
      createdAt: this.clock(),
      hash: null,
    };
    context.railgun.history.unshift(h);
    if (context.railgun.history.length > 100) context.railgun.history.pop();
    await this.save();
    let submitted = false;
    try {
      if (q.kind === "shield") {
        h.state = "submitting";
        await this.save();
        submitted = true;
        h.hash = await this.approveFunding(q.funding.id);
      } else {
        ownedRailgunDestination(q.destination, context.outputs);
        const proved = await session.prove(q.quote, (n) => {
          this.progress = { stage: "proving", percent: n };
        });
        if (this.session !== session || this.context() !== context)
          throw Error("Wallet locked during proof generation");
        if (q.expires <= this.clock())
          throw Error(
            "Broadcaster quote expired during proving; prepare again",
          );
        await this.verified();
        if (this.session !== session || this.context() !== context)
          throw Error("Wallet locked during proof generation");
        const tx = validateRailgunTransaction(proved.transaction, profile, {
          kind: q.kind,
          amount: q.amount,
        });
        h.dataHash = keccak256(tx.data);
        h.to = tx.to;
        h.state = "submitting";
        await this.save();
        submitted = true;
        if (this.session !== session || this.context() !== context)
          throw Error("Wallet locked before submission");
        h.hash = await session.broadcast(proved, q.quote);
      }
      if (!/^0x[0-9a-f]{64}$/i.test(h.hash ?? ""))
        throw Error("Broadcaster returned an invalid transaction hash");
      h.state = "submitted";
      await this.save();
      return { hash: h.hash, id: h.id };
    } catch (e) {
      if (q.kind === "shield")
        h.hash =
          context.history?.find((entry) => entry.reviewId === q.funding.id)
            ?.hash ?? h.hash;
      h.state = submitted ? "unknown" : "failed";
      try {
        await this.save();
      } catch {
        this.session = null;
      }
      throw Error(
        submitted
          ? "Submission outcome is unknown. Reconcile before trying again."
          : e.message,
      );
    } finally {
      this.progress = null;
    }
  }
  async reconcile(id, knownHash) {
    await this.verified();
    const h = this.context()?.railgun?.history.find((x) => x.id === id);
    const hash = knownHash || h?.hash;
    if (!h || !/^0x[0-9a-f]{64}$/i.test(hash ?? ""))
      throw Error("Enter the submitted transaction hash");
    const [tx, r] = await Promise.all([
      this.rpc("eth_getTransactionByHash", [hash]),
      this.rpc("eth_getTransactionReceipt", [hash]),
    ]);
    if (!r) return { state: h.state };
    if (
      !["0x0", "0x1"].includes(r.status) ||
      r.transactionHash?.toLowerCase() !== hash.toLowerCase() ||
      tx?.hash?.toLowerCase() !== hash.toLowerCase()
    )
      throw Error("Transaction receipt is malformed");
    if (
      !tx ||
      (h.kind === "unshield" &&
        (tx.to?.toLowerCase() !== h.to.toLowerCase() ||
          keccak256(tx.input) !== h.dataHash ||
          BigInt(tx.value) !== 0n))
    )
      throw Error("Transaction does not match this withdrawal");
    // A shield's transaction hash comes from the existing funding journal.
    if (h.kind === "shield" && hash !== h.hash)
      throw Error("Shield transaction hash does not match");
    const block = await this.rpc("eth_getBlockByNumber", [
      r.blockNumber,
      false,
    ]);
    if (block?.hash !== r.blockHash)
      throw Error("Transaction is not in its canonical block");
    h.hash = hash;
    h.state = r.status === "0x1" ? "included" : "failed";
    await this.save();
    return { state: h.state };
  }
  async close() {
    this.epoch++;
    for (const id of this.reviews.keys()) this.cancel(id);
    const session = this.session;
    this.session = null;
    this.progress = null;
    await session?.close();
  }
}
