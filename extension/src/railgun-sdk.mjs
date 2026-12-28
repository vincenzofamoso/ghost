import { assertSDKProfile } from "./railgun-sdk-policy.mjs";
export { assertSDKProfile } from "./railgun-sdk-policy.mjs";
import "./railgun-globals.mjs";
import * as sdk from "@railgun-community/wallet";
import { TXIDVersion } from "@railgun-community/shared-models";
import { groth16 } from "snarkjs";
import Level from "level-js";
import { Buffer } from "buffer";
import { EncryptedRailgunDB } from "./railgun-database.mjs";
import { keccak256, toHex } from "viem";

const version = TXIDVersion.V2_PoseidonMerkle;
const quiet = { log() {}, error() {} };
export async function loadRailgunBroadcaster() {
  const module = await import("@railgun-community/waku-broadcaster-client-web");
  for (const method of ["start", "stop", "findBestBroadcaster"])
    if (typeof module.WakuBroadcasterClient?.[method] !== "function")
      throw Error("Incompatible RAILGUN broadcaster SDK");
  if (typeof module.BroadcasterTransaction?.create !== "function")
    throw Error("Incompatible RAILGUN broadcaster transaction API");
  return module;
}
const call = (db, method, ...args) =>
  new Promise((resolve, reject) =>
    db[method](...args, (e, v) => (e ? reject(e) : resolve(v))),
  );
// Exported for offline CSP and SDK compatibility checks. No provider is loaded.
export async function openRailgunLocal({
  mnemonic,
  record,
  persist,
  poiNodes = [],
}) {
  const key =
    record?.encryptionKey ??
    Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  const db = new EncryptedRailgunDB(
    new Level(
      "ghost-railgun-" + keccak256(Buffer.from(key, "hex")).slice(2, 18),
    ),
    key,
  );
  await call(db, "open", {});
  const artifactStore = new sdk.ArtifactStore(
    async (path) => {
      try {
        return await call(db, "get", Buffer.from("artifact:" + path), {
          asBuffer: true,
        });
      } catch (e) {
        if (e.notFound) return null;
        throw e;
      }
    },
    async (_dir, path, data) =>
      call(db, "put", Buffer.from("artifact:" + path), Buffer.from(data), {}),
    async (path) => {
      try {
        await call(db, "get", Buffer.from("artifact:" + path), {});
        return true;
      } catch (e) {
        if (e.notFound) return false;
        throw e;
      }
    },
  );
  let started = false;
  try {
    await sdk.startRailgunEngine(
      "ghostwallet",
      db,
      false,
      artifactStore,
      false,
      false,
      poiNodes,
      [],
      false,
    );
    started = true;
    sdk.getProver().setSnarkJSGroth16({
      fullProve: (input, wasm, zkey, logger) =>
        groth16.fullProve(
          input,
          wasm,
          zkey,
          logger,
          { singleThread: true },
          { singleThread: true },
        ),
      verify: (...args) => groth16.verify(...args),
    });
    let wallet;
    if (record?.walletID) {
      try {
        wallet = await sdk.loadWalletByID(key, record.walletID, false);
      } catch {
        wallet = await sdk.createRailgunWallet(key, mnemonic, {});
      }
    } else wallet = await sdk.createRailgunWallet(key, mnemonic, {});
    if (record?.address && record.address !== wallet.railgunAddress)
      throw Error("Restored RAILGUN address changed");
    await persist({
      encryptionKey: key,
      walletID: wallet.id,
      address: wallet.railgunAddress,
    });
    return {
      wallet,
      key,
      db,
      async close() {
        sdk.unloadWalletByID(wallet.id);
        await sdk.stopRailgunEngine();
      },
    };
  } catch (e) {
    if (started) await sdk.stopRailgunEngine().catch(() => {});
    else await call(db, "close").catch(() => {});
    throw e;
  }
}
export async function createRailgunSession({
  profile,
  mnemonic,
  record,
  persist,
}) {
  const network = assertSDKProfile(profile);
  const local = await openRailgunLocal({
    mnemonic,
    record,
    persist,
    poiNodes: profile.poiNodes,
  });
  let privateBalance = null,
    waku;
  try {
    await sdk.loadProvider(
      {
        chainId: profile.chainId,
        providers: profile.rpcUrls.map((provider, i) => ({
          provider,
          priority: i + 1,
          weight: 1,
          maxLogsPerBatch: 500,
        })),
      },
      profile.networkName,
      60_000,
    );
    sdk.pauseAllPollingProviders();
    return {
      snapshot: () => privateBalance,
      async sync() {
        await sdk.refreshBalances(network.chain, [local.wallet.id]);
        const wallet = sdk.walletForID(local.wallet.id);
        const total = await sdk.balanceForERC20Token(
          version,
          wallet,
          profile.networkName,
          network.baseToken.wrappedAddress,
          false,
        );
        const spendable = await sdk.balanceForERC20Token(
          version,
          wallet,
          profile.networkName,
          network.baseToken.wrappedAddress,
          true,
        );
        privateBalance = {
          total: String(total),
          spendable: String(spendable),
          checkedAt: Date.now(),
        };
      },
      async shield(amount) {
        const result = await sdk.populateShieldBaseToken(
          version,
          profile.networkName,
          local.wallet.railgunAddress,
          toHex(crypto.getRandomValues(new Uint8Array(32))),
          { tokenAddress: network.baseToken.wrappedAddress, amount },
        );
        return result.transaction;
      },
      async quote(amount, destination) {
        if (!privateBalance)
          throw Error("Sync the private balance before withdrawing");
        if (!waku) {
          waku = await loadRailgunBroadcaster();
          if (!profile.trustedFeeSigners?.length)
            throw Error("Reviewed broadcaster fee signers are required");
          await waku.WakuBroadcasterClient.start(
            network.chain,
            {
              trustedFeeSigner: profile.trustedFeeSigners,
              additionalDirectPeers: profile.wakuPeers,
              useDNSDiscovery: false,
              enableHealthcheckLogs: false,
            },
            () => {},
            quiet,
          );
        }
        const selected = waku.WakuBroadcasterClient.findBestBroadcaster(
          network.chain,
          network.baseToken.wrappedAddress,
          true,
        );
        if (!selected)
          throw Error(
            "No broadcaster is currently available; try again after it connects",
          );
        if (
          selected.tokenFee.relayAdapt?.toLowerCase() !==
          network.relayAdaptContract.toLowerCase()
        )
          throw Error("Broadcaster uses a different relay deployment");
        const provider = sdk.getFallbackProviderForNetwork(profile.networkName);
        const feeData = await provider.getFeeData();
        if (!feeData.gasPrice || feeData.gasPrice <= 0n)
          throw Error("A current gas quote is required");
        const originalGas = {
          evmGasType: 0,
          gasPrice: feeData.gasPrice,
          gasEstimate: 0n,
        };
        const token = {
          tokenAddress: network.baseToken.wrappedAddress,
          amount,
        };
        const feeToken = {
          tokenAddress: token.tokenAddress,
          feePerUnitGas: BigInt(selected.tokenFee.feePerUnitGas),
        };
        const estimated = await sdk.gasEstimateForUnprovenUnshieldBaseToken(
          version,
          profile.networkName,
          destination,
          local.wallet.id,
          local.key,
          token,
          originalGas,
          feeToken,
          false,
        );
        const gasDetails = {
          ...originalGas,
          gasEstimate: (estimated.gasEstimate * 120n + 99n) / 100n,
        };
        const fee = sdk.calculateBroadcasterFeeERC20Amount(
          feeToken,
          gasDetails,
        ).amount;
        if (amount + fee > BigInt(privateBalance.spendable))
          throw Error(
            "Insufficient spendable private balance for amount and broadcaster fee",
          );
        return {
          amount,
          destination,
          fee,
          expires: selected.tokenFee.expiration,
          selected,
          token,
          gasDetails,
          feeRecipient: {
            tokenAddress: token.tokenAddress,
            amount: fee,
            recipientAddress: selected.railgunAddress,
          },
        };
      },
      async prove(q, onProgress) {
        await sdk.generateUnshieldBaseTokenProof(
          version,
          profile.networkName,
          q.destination,
          local.wallet.id,
          local.key,
          q.token,
          q.feeRecipient,
          false,
          q.gasDetails.gasPrice,
          onProgress,
        );
        return sdk.populateProvedUnshieldBaseToken(
          version,
          profile.networkName,
          q.destination,
          local.wallet.id,
          q.token,
          q.feeRecipient,
          false,
          q.gasDetails.gasPrice,
          q.gasDetails,
        );
      },
      async broadcast(proved, q) {
        if (q.expires <= Date.now()) throw Error("Broadcaster quote expired");
        const tx = await waku.BroadcasterTransaction.create(
          version,
          proved.transaction.to,
          proved.transaction.data,
          q.selected.railgunAddress,
          q.selected.tokenFee.feesID,
          network.chain,
          proved.nullifiers ?? [],
          q.gasDetails.gasPrice,
          true,
          proved.preTransactionPOIsPerTxidLeafPerList,
        );
        return tx.send();
      },
      async close() {
        await waku?.WakuBroadcasterClient.stop();
        await sdk.unloadProvider(profile.networkName);
        await local.close();
      },
    };
  } catch (e) {
    await local.close();
    throw e;
  }
}
