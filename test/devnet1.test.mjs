import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  bytesToHex,
  hexToBytes,
  concatHex,
  toHex,
  keccak256,
  padHex,
} from "viem";
import { sphincs160 } from "@hypertree/core";
import * as wallet from "../src/devnet1/wallet.mjs";
import {
  PROFILE,
  ACCOUNT_VERSION,
  CHAIN_ID,
  CHAIN_HEX,
  GENESIS,
} from "../src/devnet1/profile.mjs";
import {
  makePlan,
  signatureHash,
  transactionHash,
  frameCallRequest,
  encodeFrameTransaction,
} from "../src/devnet1/frames.mjs";
import { claim } from "../src/devnet1/account.mjs";
import { assertNetwork, preflight, inspect } from "../src/devnet1/network.mjs";
import {
  identity as legacyIdentity,
  publicIdentity,
  destroy as destroyLegacy,
} from "../src/stealth.mjs";
import { backupProfile } from "../src/interop-profiles.mjs";
import { seal, unseal } from "../src/vault.mjs";
import { RpcError } from "../src/network.mjs";
import {
  validate,
  server,
  UPSTREAM,
  DEVNET1_UPSTREAM,
} from "../server/rpc.mjs";
import { execute } from "./helpers/account-vm.mjs";
const seed = new Uint8Array(32).fill(61),
  destination = "0x" + "11".repeat(20),
  password = "public regression fixture password";
const fixture = JSON.parse(
  await readFile(
    new URL("./fixtures/devnet1/reference-spend.json", import.meta.url),
  ),
);
function fromRpc(v) {
  return {
    chainId: Number(BigInt(v.chainId)),
    nonce: BigInt(v.nonce),
    sender: v.from,
    frames: v.frames.map((f) => ({
      ...f,
      mode: Number(BigInt(f.mode)),
      flags: Number(BigInt(f.flags)),
      gasLimit: BigInt(f.executionGas),
      stateGasLimit: BigInt(f.stateGas),
      value: BigInt(f.value),
    })),
    maxFee: BigInt(v.maxFee),
    maxPriorityFeePerGas: BigInt(v.maxPriorityFeePerGas),
  };
}
test("devnet-1 canonical SHAKE hash and proof verify against a publicly included independent transaction", async () => {
  const tx = fromRpc(fixture),
    hash = signatureHash(tx),
    data = hexToBytes(tx.frames[0].data);
  assert.equal(transactionHash(tx), fixture.hash);
  assert.equal(hexToBytes(hash).length, 40);
  assert.equal(
    await sphincs160.verify(
      data.slice(2, 42),
      hexToBytes(hash),
      data.slice(82),
    ),
    true,
  );
  const changed = structuredClone(tx);
  changed.nonce++;
  assert.notEqual(transactionHash(changed), fixture.hash);
  assert.equal(
    await sphincs160.verify(
      data.slice(2, 42),
      hexToBytes(signatureHash(changed)),
      data.slice(82),
    ),
    false,
  );
});
test("devnet-1 discovery, signing and encrypted recovery retain their own keys and addresses", async () => {
  const owner = await wallet.identity(seed);
  let restored;
  try {
    const output = wallet.generateOutput(owner.meta);
    assert.equal(owner.pq.publicKey.length, 40);
    assert.equal(hexToBytes(owner.meta).length, 1678);
    assert.equal(
      wallet.scanOutput(owner, output.envelope).address,
      output.address,
    );
    assert.equal(
      wallet.scanOutput(owner, { ...output.envelope, chainId: 705632405 }),
      null,
    );
    assert.equal(
      wallet.scanOutput(owner, {
        ...output.envelope,
        profile: "ghost-devnet-0-v3",
      }),
      null,
    );
    const signed = await wallet.prepare(owner, output.envelope, {
      destination,
      amount: 100n,
    });
    assert.equal(signed.signatureBytes, 6772);
    const proof = hexToBytes(signed.tx.frames[0].data);
    assert.equal(
      await sphincs160.verify(
        owner.pq.publicKey,
        hexToBytes(signatureHash(signed.tx)),
        proof.slice(82),
      ),
      true,
    );
    assert.equal(signed.hash, signatureHash(signed.tx).slice(0, 66));
    // 23,600 proof + 65,000 deploy + 10,000 VERIFY stays below the
    // public-mempool's 100,000 execution / 500,000 state prefix caps.
    assert.equal(
      signed.tx.frames.slice(0, -1).reduce((n, f) => n + f.gasLimit, 0),
      98600,
    );
    assert.equal(
      signed.tx.frames.slice(0, -1).reduce((n, f) => n + f.stateGasLimit, 0),
      500000,
    );
    const encrypted = await wallet.backup(
      owner,
      [output.envelope],
      1,
      password,
    );
    restored = await wallet.restore(encrypted, password);
    assert.equal(
      wallet.publicIdentity(restored.owner).fingerprint,
      wallet.publicIdentity(owner).fingerprint,
    );
    assert.equal(restored.outputs[0].address, output.address);
    assert.equal(restored.signatures, 1);
    const payload = await unseal(encrypted, password);
    assert.throws(() => backupProfile(payload), /Unsupported backup profile/);
    delete payload.profile;
    await assert.rejects(
      wallet.restore(await seal(payload, password), password),
      /explicit GHOST devnet-1/,
    );
  } finally {
    wallet.destroy(owner);
    wallet.destroy(restored?.owner);
  }
});
test("same seed cannot silently migrate a historical wallet to devnet-1", async () => {
  const old = await legacyIdentity(seed),
    next = await wallet.identity(seed);
  try {
    assert.notEqual(next.publicKey, bytesToHex(old.pq.publicKey));
    assert.notEqual(next.meta, publicIdentity(old).meta);
    assert.throws(() => wallet.parseMeta(old.meta), /tagged GHOST devnet-1/);
    await assert.rejects(
      wallet.restore(
        await seal(
          {
            schema: "ghost/research-identity/v1",
            accountVersion: "ghost-pqsab-experimental-v3",
            seed: bytesToHex(seed),
            outputs: [],
            signatures: 0,
          },
          password,
        ),
        password,
      ),
      /explicit GHOST devnet-1/,
    );
  } finally {
    destroyLegacy(old);
    wallet.destroy(next);
  }
});
test("new HASCLAIM account binds the complete raw public key and transaction placeholder", async () => {
  const owner = await wallet.identity(seed);
  try {
    const output = wallet.generateOutput(owner.meta),
      data = claim(owner.publicKey),
      args = { runtime: output.runtime, data, claimData: data };
    assert.deepEqual(execute(args), { effect: "approve", scope: 3n });
    for (const change of [
      { claim: false },
      { data: data.slice(0, -2) + "01" },
      { data: data + "00" },
      { sender: 22n },
      { resolvedTarget: 22n },
      { type: 2 },
      { caller: 0x1234n },
    ])
      assert.throws(() => execute({ ...args, ...change }), /revert/);
    assert.deepEqual(execute({ ...args, caller: 44n }), { effect: "none" });
    const sendData = concatHex([destination, toHex(100n, { size: 32 })]);
    assert.deepEqual(execute({ ...args, data: sendData, mode: 2 }), {
      effect: "call",
      to: BigInt(destination),
      value: 100n,
    });
    assert.throws(
      () => execute({ ...args, data: sendData, mode: 2, callResult: false }),
      /revert/,
    );
  } finally {
    wallet.destroy(owner);
  }
});
test("devnet-1 plans refuse cross-profile outputs, foreign chains and excessive budgets", async () => {
  const owner = await wallet.identity(seed);
  try {
    const o = wallet.generateOutput(owner.meta),
      options = { destination, amount: 1n };
    for (const change of [
      { chainId: 705632405 },
      { maxFee: 6000000000000000n },
      { amount: 0n },
      { nonce: -1n },
      { priority: -1n },
      { destination: o.address },
    ])
      assert.throws(() => makePlan(o, { ...options, ...change }));
    assert.throws(() =>
      makePlan({ ...o, profile: "ghost-devnet-0-v3" }, options),
    );
  } finally {
    wallet.destroy(owner);
  }
});
test("network identity needs both chain ID and pinned genesis", async () => {
  await assertNetwork(async (m) =>
    m === "eth_chainId" ? CHAIN_HEX : { hash: GENESIS },
  );
  await assert.rejects(
    assertNetwork(async (m) =>
      m === "eth_chainId" ? CHAIN_HEX : { hash: "0x" + "00".repeat(32) },
    ),
    /genesis/,
  );
  await assert.rejects(
    assertNetwork(async () => "0x2a0f1895"),
    /Wrong network/,
  );
});
test("preflight refuses RPCs that ignore proofs and does not call them inclusion evidence", async () => {
  const tx = fromRpc(fixture);
  let calls = 0;
  const rpc = async (m) => {
    if (m === "eth_chainId") return CHAIN_HEX;
    if (m === "eth_getBlockByNumber") return { hash: GENESIS };
    if (m === "eth_call") {
      if (++calls === 1)
        throw new RpcError("EIP-8141 proof frame failed", -32003);
      return "0x";
    }
    if (m === "eth_estimateGas") return "0x90000";
    throw Error(m);
  };
  assert.equal((await preflight(rpc, tx)).gasEstimate, "0x90000");
  await assert.rejects(
    preflight(
      async (m) =>
        m === "eth_chainId"
          ? CHAIN_HEX
          : m === "eth_getBlockByNumber"
            ? { hash: GENESIS }
            : "0x",
      tx,
    ),
    /invalid proof/,
  );
});
test("relay pins each route to its own chain and refuses overrides", async () => {
  const tx = fromRpc(fixture),
    call = frameCallRequest(tx),
    request = (method, params) => ({ jsonrpc: "2.0", id: 1, method, params });
  // This independent native-default-account tx has a different send layout;
  // relay tests use a GHOST account plan and its capped packed ETH send.
  const owner = await wallet.identity(seed);
  try {
    const o = wallet.generateOutput(owner.meta),
      p = makePlan(o, { destination, amount: 1n }),
      rpcCall = frameCallRequest(p);
    for (const m of ["eth_call", "eth_estimateGas"]) {
      validate(request(m, [rpcCall, "latest"]), CHAIN_ID);
      assert.throws(() => validate(request(m, [rpcCall, "latest"])));
      assert.throws(() =>
        validate(request(m, [rpcCall, "latest", {}]), CHAIN_ID),
      );
    }
    validate(
      request("eth_sendRawTransaction", [encodeFrameTransaction(p)]),
      CHAIN_ID,
    );
    assert.throws(() =>
      validate(request("eth_sendRawTransaction", [encodeFrameTransaction(p)])),
    );
  } finally {
    wallet.destroy(owner);
  }
  validate(request("eth_getBlockByNumber", ["0x0", false]), CHAIN_ID);
  assert.throws(() =>
    validate(request("eth_getBlockByNumber", ["latest", true]), CHAIN_ID),
  );
  const seen = [],
    app = server(async (url, o) => {
      seen.push(url);
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: url === UPSTREAM ? "0x2a0f1895" : CHAIN_HEX,
        }),
      );
    });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  try {
    for (const route of ["/rpc", "/rpc?network=devnet-1"]) {
      const response = await fetch(
        "http://127.0.0.1:" + app.address().port + route,
        { method: "POST", body: JSON.stringify(request("eth_chainId", [])) },
      );
      assert.equal(response.status, 200);
    }
    assert.deepEqual(seen, [UPSTREAM, DEVNET1_UPSTREAM]);
  } finally {
    await new Promise((r) => app.close(r));
  }
});
test("devnet-1 web and packaged extension core stay identical", async () => {
  for (const name of [
    "profile",
    "account",
    "frames",
    "wallet",
    "network",
    "worker",
    "main",
  ]) {
    assert.equal(
      await readFile(
        new URL(`../src/devnet1/${name}.mjs`, import.meta.url),
        "utf8",
      ),
      await readFile(
        new URL(`../extension/src/core/devnet1/${name}.mjs`, import.meta.url),
        "utf8",
      ),
      name,
    );
  }
});

test("payment verification refuses missing transfers, wrong runtimes and modified saved attempts", async () => {
  const owner = await wallet.identity(seed);
  try {
    const output = wallet.generateOutput(owner.meta);
    const signed = await wallet.prepare(owner, output.envelope, {
      destination,
      amount: 100n,
    });
    const attempt = { profile: PROFILE, ...signed };
    let code = output.runtime;
    const receipt = {
      transactionHash: signed.hash,
      blockNumber: "0x1",
      frameReceipts: signed.tx.frames.map(() => ({ status: "0x1", logs: [] })),
    };
    const transfer = {
      address: "0x" + "ff".repeat(19) + "fe",
      topics: [
        keccak256(toHex("Transfer(address,address,uint256)")),
        padHex(output.address, { size: 32 }),
        padHex(destination, { size: 32 }),
      ],
      data: toHex(100n, { size: 32 }),
    };
    const rpc = async (m) =>
      m === "eth_chainId"
        ? CHAIN_HEX
        : m === "eth_getBlockByNumber"
          ? { hash: GENESIS }
          : m === "eth_getTransactionReceipt"
            ? receipt
            : code;
    assert.equal((await inspect(rpc, attempt)).paymentVerified, false);
    receipt.frameReceipts.at(-1).logs = [transfer];
    assert.equal((await inspect(rpc, attempt)).paymentVerified, true);
    code = "0x6000";
    assert.equal((await inspect(rpc, attempt)).paymentVerified, false);
    code = output.runtime;
    receipt.frameReceipts[1].status = "0x0";
    assert.equal((await inspect(rpc, attempt)).paymentVerified, false);
    const modified = structuredClone(attempt);
    modified.tx.nonce++;
    await assert.rejects(inspect(rpc, modified), /payment hash/);
  } finally {
    wallet.destroy(owner);
  }
});
