import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { VaultEngine } from "../src/vault-engine.mjs";
import { CHAIN_HEX } from "../src/config.mjs";
test("a stealth payment in an orphaned block stays pending until canonical evidence agrees", async () => {
  const receipt = JSON.parse(
    await readFile(
      new URL("./fixtures/ghost-roundtrip-receipt.json", import.meta.url),
    ),
  );
  let canonical = false;
  const rpc = async (method) => {
    if (method === "eth_chainId") return CHAIN_HEX;
    if (method === "eth_getTransactionReceipt") return receipt;
    if (method === "eth_getCode") return "0x6000";
    if (method === "eth_getBalance") return "0x0";
    if (method === "eth_getBlockByNumber")
      return { hash: canonical ? receipt.blockHash : "0x" + "11".repeat(32) };
    throw Error("Unexpected method " + method);
  };
  const engine = new VaultEngine({ rpc, persist: async () => {} });
  await engine.create(
    "canonical fixture password",
    "test test test test test test test test test test test junk",
  );
  engine.payload.history = [
    {
      id: "fixture",
      hash: receipt.transactionHash,
      kind: "stealth",
      from: receipt.from,
      to: "0xBF2710F0e2C0940F55853765Bb0AD244c6c79811",
      value: "100000000000000",
      maxFee: "2000000000000000",
      nonce: "0",
      state: "unknown",
      createdAt: 1,
      frameCount: 4,
      runtime: "0x6000",
    },
  ];
  assert.equal((await engine.reconcile())[0].state, "unknown");
  canonical = true;
  assert.equal((await engine.reconcile())[0].state, "included");
  engine.lock();
});
