import { test } from "node:test";
import assert from "node:assert/strict";
import { server, validate, UPSTREAM } from "../server/rpc.mjs";
import {
  makePlan,
  encodeFrameTransaction,
  rpcTransaction,
  frameCallRequest,
} from "../src/frames.mjs";
const r = (method, params = []) => ({ jsonrpc: "2.0", id: 1, method, params });
test("relay refuses arbitrary methods, destinations and mainnet transactions", async () => {
  assert.throws(() => validate(r("personal_unlockAccount", [])));
  assert.throws(() =>
    validate(
      r("eth_getLogs", [
        {
          address: "0x" + "11".repeat(20),
          fromBlock: "0x1",
          toBlock: "0x2",
          topics: [],
        },
      ]),
    ),
  );
  assert.throws(() => validate(r("eth_sendRawTransaction", ["0x02abcd"])));
  const tx = makePlan(
    {
      address: "0x" + "11".repeat(20),
      claimKey: "0x" + "77".repeat(32),
      mode: 1,
      salt: "0x" + "88".repeat(32),
      initCode: "0x6000",
    },
    { destination: "0x" + "22".repeat(20), amount: 100n },
  );
  validate(r("eth_sendRawTransaction", [encodeFrameTransaction(tx)]));
  assert.throws(() =>
    validate(
      r("eth_sendRawTransaction", [
        encodeFrameTransaction({ ...tx, chainId: 1 }),
      ]),
    ),
  );
  assert.throws(() =>
    validate(
      r("eth_sendRawTransaction", [
        encodeFrameTransaction({ ...tx, maxFee: 6000000000000000n }),
      ]),
    ),
  );
  assert.throws(() =>
    validate(r("eth_getBalance", ["0x" + "11".repeat(20), "earliest"])),
  );
});
test("same-origin relay forwards only JSON to the pinned devnet and has no signer", async () => {
  const calls = [],
    app = server(async (url, options) => {
      calls.push({ url, options });
      const q = JSON.parse(options.body);
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: q.id, result: "0x2a0f1895" }),
      );
    });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + app.address().port;
  try {
    const health = await (await fetch(base + "/health")).json();
    assert.equal(health.signer, false);
    const result = await (
      await fetch(base + "/rpc", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "not-forwarded",
        },
        body: JSON.stringify(r("eth_chainId")),
      })
    ).json();
    assert.equal(result.result, "0x2a0f1895");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, UPSTREAM);
    assert.equal(calls[0].options.headers.Authorization, undefined);
    assert.equal(calls[0].options.headers["X-ERPC-Use-Upstream"], "*reth*");
    const bad = await fetch(base + "/rpc", {
      method: "POST",
      body: JSON.stringify(r("eth_accounts")),
    });
    assert.equal(bad.status, 400);
    assert.equal(calls.length, 1);
    assert.equal((await fetch(base + "/rpc")).status, 404);
  } finally {
    await new Promise((resolve) => app.close(resolve));
  }
});
test("frame preflight relay rejects state overrides, foreign chains and excessive budgets", () => {
  const plan = makePlan({ address: "0x" + "11".repeat(20), claimKey: "0x" + "77".repeat(32),
    mode: 1, salt: "0x" + "88".repeat(32), initCode: "0x6000" },
    { destination: "0x" + "22".repeat(20), amount: 100n });
  const call = frameCallRequest(plan);
  for (const method of ["eth_call", "eth_estimateGas"]) {
    validate(r(method, [call, "latest"]));
    assert.throws(() => validate(r(method, [call, "latest", {}])));
    for (const patch of [{ chainId: "0x1" }, { maxFee: "0xffffffffffffffff" },
      { frames: [] }, { stateOverrides: {} }, { blobVersionedHashes: [] }])
      assert.throws(() => validate(r(method, [{ ...call, ...patch }, "latest"])));
    const bad = structuredClone(call);
    bad.frames[0].executionGas = "0xffffff";
    assert.throws(() => validate(r(method, [bad, "latest"])));
  }
});
test("relay preserves structured upstream validation errors returned with HTTP 500", async () => {
  const app = server(async (_url, options) => new Response(JSON.stringify({
    jsonrpc: "2.0", id: JSON.parse(options.body).id,
    error: { code: -32603, message: "EIP-8141 proof frame failed" },
  }), { status: 500 }));
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch("http://127.0.0.1:" + app.address().port + "/rpc", {
      method: "POST", body: JSON.stringify(r("eth_chainId")),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).error.code, -32603);
  } finally { await new Promise((resolve) => app.close(resolve)); }
});

// The production launcher uses a current -> versioned-release symlink.
test("relay starts when launched through a managed-release symlink", async () => {
  const { mkdtemp, copyFile, symlink, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawn } = await import("node:child_process");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { createServer } = await import("node:net");
  const probe = createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const directory = await mkdtemp(join(tmpdir(), "ghost-relay-"));
  let child;
  try {
    await copyFile(
      new URL("../server/rpc.mjs", import.meta.url),
      join(directory, "release.mjs"),
    );
    await symlink(
      join(directory, "release.mjs"),
      join(directory, "current.mjs"),
    );
    child = spawn(process.execPath, [join(directory, "current.mjs")], {
      env: { ...process.env, GHOST_RPC_PORT: String(port) },
      stdio: "ignore",
    });
    let result;
    for (let i = 0; i < 50; i++) {
      try {
        result = await (
          await fetch("http://127.0.0.1:" + port + "/health")
        ).json();
        break;
      } catch {}
      await delay(50);
    }
    assert.equal(result?.signer, false);
    assert.equal(child.exitCode, null);
  } finally {
    child?.kill("SIGTERM");
    await rm(directory, { recursive: true, force: true });
  }
});
