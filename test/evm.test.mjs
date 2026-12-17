import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { identity, generateOutput, destroy } from "../src/stealth.mjs";
import { FACTORY } from "../src/account.mjs";
import { concatHex } from "viem";
const FACTORY_CODE =
  "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  return port;
}
test("local EVM funds the counterfactual address and deploys exactly its committed runtime", async () => {
  const port = await freePort(),
    child = spawn(
      process.env.ANVIL_BIN || "anvil",
      [
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--chain-id",
        "31337",
        "--silent",
      ],
      { stdio: "ignore" },
    );
  let error;
  child.on("error", (e) => (error = e));
  let id = 0,
    owner;
  const rpc = async (method, params = []) => {
    const d = await (
      await fetch("http://127.0.0.1:" + port, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      })
    ).json();
    if (d.error) throw Error(d.error.message);
    return d.result;
  };
  async function receipt(hash) {
    for (let i = 0; i < 80; i++) {
      const r = await rpc("eth_getTransactionReceipt", [hash]);
      if (r) return r;
      await delay(50);
    }
    throw Error("Local receipt timed out");
  }
  try {
    for (let i = 0; i < 50; i++) {
      if (error) throw error;
      try {
        if ((await rpc("eth_chainId")) === "0x7a69") break;
      } catch {}
      await delay(100);
    }
    assert.equal(await rpc("eth_chainId"), "0x7a69");
    const [from, to] = await rpc("eth_accounts");
    await rpc("anvil_setCode", [FACTORY, FACTORY_CODE]);
    owner = await identity();
    const o = generateOutput(owner.meta);
    assert.equal(await rpc("eth_getCode", [o.address, "latest"]), "0x");
    const fund = await rpc("eth_sendTransaction", [
      { from, to: o.address, value: "0x1000" },
    ]);
    assert.equal((await receipt(fund)).status, "0x1");
    assert.equal(
      BigInt(await rpc("eth_getBalance", [o.address, "latest"])),
      4096n,
    );
    const deploy = await rpc("eth_sendTransaction", [
      {
        from,
        to: FACTORY,
        data: concatHex([o.salt, o.initCode]),
        gas: "0xf4240",
      },
    ]);
    assert.equal((await receipt(deploy)).status, "0x1");
    assert.equal(
      (await rpc("eth_getCode", [o.address, "latest"])).toLowerCase(),
      o.runtime.toLowerCase(),
    );
    const direct = await rpc("eth_sendTransaction", [
      {
        from: to,
        to: o.address,
        data: concatHex([to, "0x" + "00".repeat(31) + "01"]),
        gas: "0x186a0",
      },
    ]);
    assert.equal((await receipt(direct)).status, "0x1");
    assert.equal(
      BigInt(await rpc("eth_getBalance", [o.address, "latest"])),
      4096n,
      "ordinary attacker calls cannot sweep",
    );
  } finally {
    destroy(owner);
    child.kill("SIGTERM");
  }
});
