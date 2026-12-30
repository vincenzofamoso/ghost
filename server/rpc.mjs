import http from "node:http";
export const UPSTREAM = "https://rpc.hegota-devnet-0.ethpandaops.io";
export const DEVNET1_UPSTREAM = "https://rpc.hegota-devnet-1.ethpandaops.io";
const ALLOWED = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getBalance",
  "eth_getCode",
  "eth_getTransactionCount",
  "eth_getLogs",
  "eth_getTransactionReceipt",
  "eth_call",
  "eth_estimateGas",
  "eth_simulateV1",
  "eth_sendRawTransaction",
]);
const address = (x) => typeof x === "string" && /^0x[0-9a-f]{40}$/i.test(x),
  quantity = (x) => typeof x === "string" && /^0x[0-9a-f]{1,16}$/i.test(x);
function rlp(input) {
  const data = Buffer.from(input.slice(2), "hex");
  function at(i) {
    const b = data[i];
    if (b === undefined) throw Error("Truncated RLP");
    if (b < 128) return [data.subarray(i, i + 1), i + 1];
    let length,
      start,
      list = b >= 192;
    if (b <= 183) {
      length = b - 128;
      start = i + 1;
    } else if (b <= 191) {
      const n = b - 183;
      length = Number(
        BigInt("0x" + data.subarray(i + 1, i + 1 + n).toString("hex")),
      );
      start = i + 1 + n;
    } else if (b <= 247) {
      length = b - 192;
      start = i + 1;
    } else {
      const n = b - 247;
      length = Number(
        BigInt("0x" + data.subarray(i + 1, i + 1 + n).toString("hex")),
      );
      start = i + 1 + n;
    }
    if (
      !Number.isSafeInteger(length) ||
      length > 40000 ||
      start + length > data.length
    )
      throw Error("Invalid RLP length");
    if (!list) return [data.subarray(start, start + length), start + length];
    const values = [];
    let cursor = start;
    while (cursor < start + length) {
      let value;
      [value, cursor] = at(cursor);
      values.push(value);
      if (values.length > 64) throw Error("RLP list limit");
    }
    if (cursor !== start + length) throw Error("Invalid RLP list");
    return [values, cursor];
  }
  const [value, end] = at(0);
  if (end !== data.length) throw Error("Trailing RLP bytes");
  return value;
}
const uint = (b) => {
  if (!Buffer.isBuffer(b) || b.length > 32) throw Error("Invalid integer");
  return b.length ? BigInt("0x" + b.toString("hex")) : 0n;
};
function validateFrameCall(p, chainId) {
  const tx = p[0];
  const keys = ["type", "chainId", "nonce", "from", "frames", "maxFee", "maxPriorityFeePerGas"];
  if (p.length !== 2 || p[1] !== "latest" || !tx ||
      Object.keys(tx).some((k) => !keys.includes(k)) ||
      tx.type !== "0x6" || tx.chainId !== "0x" + chainId.toString(16) ||
      !address(tx.from) || !quantity(tx.nonce) ||
      !quantity(tx.maxFee) || BigInt(tx.maxFee) <= 0n || BigInt(tx.maxFee) > 5000000000000000n ||
      !quantity(tx.maxPriorityFeePerGas) || BigInt(tx.maxPriorityFeePerGas) > 100000000000n ||
      !Array.isArray(tx.frames) || tx.frames.length < 3 || tx.frames.length > 5)
    throw Error("Only capped, unmodified-state devnet frame preflights are accepted");
  for (const f of tx.frames) {
    if (!f || Object.keys(f).some((k) => !["mode", "flags", "target", "executionGas", "stateGas", "value", "data"].includes(k)) ||
        !["0x0", "0x1", "0x2", "0x3"].includes(f.mode) ||
        !["0x0", "0x1", "0x2", "0x3"].includes(f.flags) || !address(f.target) ||
        !quantity(f.executionGas) || BigInt(f.executionGas) > 100000n ||
        !quantity(f.stateGas) || BigInt(f.stateGas) > 500000n || f.value !== "0x0" ||
        typeof f.data !== "string" || !/^0x(?:[0-9a-f]{2}){0,7000}$/i.test(f.data) ||
        (chainId === 705632405 && f.data.length > 13002))
      throw Error("Frame preflight exceeds research limits");
    if (f.mode === "0x2" && (f.target.toLowerCase() !== tx.from.toLowerCase() ||
        f.data.length !== 106 || BigInt("0x" + f.data.slice(42)) > 10000000000000000n))
      throw Error("Only capped native-ETH account calls are accepted");
  }
}
export function validate(request, chainId = 705632405) {
  if (![705632405, 702633016].includes(chainId)) throw Error("Unsupported network");
  if (
    !request ||
    Array.isArray(request) ||
    request.jsonrpc !== "2.0" ||
    !Number.isSafeInteger(request.id) ||
    !ALLOWED.has(request.method) ||
    !Array.isArray(request.params)
  )
    throw Error("Unsupported research RPC request");
  const p = request.params,
    m = request.method;
  if (["eth_call", "eth_estimateGas"].includes(m)) validateFrameCall(p, chainId);
  if (m === "eth_getBlockByNumber" && !(p.length === 2 && p[0] === "0x0" && p[1] === false))
    throw Error("Only genesis identity reads are available");
  if (["eth_chainId", "eth_blockNumber"].includes(m) && p.length !== 0)
    throw Error("Unexpected parameters");
  if (
    ["eth_getBalance", "eth_getCode", "eth_getTransactionCount"].includes(m) &&
    !(p.length === 2 && address(p[0]) && (["latest", "pending"].includes(p[1]) || quantity(p[1])))
  )
    throw Error("Invalid account read");
  if (
    m === "eth_getTransactionReceipt" &&
    !(p.length === 1 && /^0x[0-9a-f]{64}$/i.test(p[0]))
  )
    throw Error("Invalid receipt hash");
  if (m === "eth_getLogs") {
    const f = p[0];
    if (
      p.length !== 1 ||
      !f ||
      f.address?.toLowerCase() !==
        "0x55649e01b5df198d18d95b5cc5051630cfd45564" ||
      !quantity(f.fromBlock) ||
      !quantity(f.toBlock) ||
      BigInt(f.toBlock) < BigInt(f.fromBlock) ||
      BigInt(f.toBlock) - BigInt(f.fromBlock) > 499n ||
      !Array.isArray(f.topics) ||
      f.topics.length !== 2 ||
      f.topics.some((x) => !/^0x[0-9a-f]{64}$/i.test(x))
    )
      throw Error("Only bounded experimental-announcer logs are available");
  }
  if (m === "eth_simulateV1") {
    const blocks = p[0]?.blockStateCalls;
    if (
      p.length !== 2 ||
      p[1] !== "latest" ||
      !Array.isArray(blocks) ||
      blocks.length !== 1 ||
      !Array.isArray(blocks[0].calls) ||
      blocks[0].calls.length !== 1 ||
      blocks[0].stateOverrides
    )
      throw Error("Only one unmodified-state frame simulation is available");
    const tx = blocks[0].calls[0];
    if (
      BigInt(tx.maxFee) > 5000000000000000n ||
      tx.frames?.some(
        (f) =>
          !quantity(f.gasLimit) ||
          !quantity(f.stateGasLimit) ||
          BigInt(f.gasLimit) > 100000n ||
          BigInt(f.stateGasLimit) > 500000n,
      )
    )
      throw Error("Simulation budgets exceed research limits");
    if (
      tx.type !== "0x6" ||
      BigInt(tx.chainId) !== BigInt(chainId) ||
      !Array.isArray(tx.frames) ||
      tx.frames.length > 5
    )
      throw Error("Only pinned devnet frame transactions are accepted");
  }
  if (m === "eth_sendRawTransaction") {
    if (
      p.length !== 1 ||
      typeof p[0] !== "string" ||
      !/^0x06[0-9a-f]{2,32000}$/i.test(p[0]) ||
      p[0].length % 2
    )
      throw Error("Only bounded type-6 transactions are accepted");
    const tx = rlp("0x" + p[0].slice(4));
    if (
      !Array.isArray(tx) ||
      tx.length !== 7 ||
      uint(tx[0]) !== BigInt(chainId) ||
      !Array.isArray(tx[1]) ||
      tx[1].length ||
      !Buffer.isBuffer(tx[3]) ||
      tx[3].length !== 20 ||
      !Array.isArray(tx[4]) ||
      tx[4].length < 3 ||
      tx[4].length > 5 ||
      !Array.isArray(tx[5]) ||
      tx[5].length !== 2 ||
      uint(tx[5][0]) > 5000000000000000n ||
      !Array.isArray(tx[6]) ||
      tx[6].length
    )
      throw Error(
        "Only capped, blob-free devnet frame transactions are accepted",
      );
    for (const f of tx[4]) {
      if (
        !Array.isArray(f) ||
        f.length !== 6 ||
        !Array.isArray(f[3]) ||
        f[3].length !== 2 ||
        uint(f[3][0]) > 100000n ||
        uint(f[3][1]) > 500000n ||
        uint(f[4]) !== 0n ||
        !Buffer.isBuffer(f[5])
      )
        throw Error("Frame budgets exceed the research relay limit");
      if (uint(f[0]) === 2n) {
        if (
          !f[2].equals(tx[3]) ||
          f[5].length !== 52 ||
          uint(f[5].subarray(20)) > 10000000000000000n
        )
          throw Error("Only capped native-ETH account calls are accepted");
      }
    }
  }
  return request;
}
export function server(fetcher = fetch) {
  return http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "GET" && req.url === "/health") {
      res.end(
        JSON.stringify({ status: "ok", project: "ghost-rpc", signer: false }),
      );
      return;
    }
    if (req.method !== "POST" || !["/rpc", "/rpc?network=devnet-1"].includes(req.url)) {
      res.writeHead(404);
      res.end("{}");
      return;
    }
    let bytes = 0,
      parts = [];
    try {
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 40000) {
          res.writeHead(413);
          res.end(JSON.stringify({ error: "Research request too large" }));
          req.destroy();
          return;
        }
        parts.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
      const devnet1 = req.url === "/rpc?network=devnet-1";
      validate(body, devnet1 ? 702633016 : 705632405);
      const response = await fetcher(devnet1 ? DEVNET1_UPSTREAM : UPSTREAM, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ERPC-Use-Upstream": "*reth*" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
        redirect: "error",
      });
      const text = await response.text();
      if (text.length > 1500000) throw Error("Upstream response too large");
      let data;
      try { data = JSON.parse(text); } catch {}
      const structured = data?.jsonrpc === "2.0" && data.id === body.id;
      // eRPC returns HTTP 500 for ordinary JSON-RPC validation rejections.
      // Preserve those errors so preflight controls can recognize rejection.
      if (!response.ok && !(structured && Number.isInteger(data.error?.code) && typeof data.error?.message === "string")) {
        res.writeHead(response.status === 406 ? 406 : 502);
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: -32098,
              message:
                "Devnet upstream unavailable (HTTP " +
                response.status +
                "). No inclusion result established.",
            },
          }),
        );
        return;
      }
      if (
        !structured ||
        (!Object.hasOwn(data, "result") && !data.error)
      )
        throw Error("Invalid upstream response");
      res.end(JSON.stringify(data));
    } catch (error) {
      if (res.headersSent) return;
      res.writeHead(error.name === "TimeoutError" ? 504 : 400);
      res.end(
        JSON.stringify({
          error:
            "Research relay request failed. No submission outcome or inclusion is established.",
        }),
      );
    }
  });
}
if (import.meta.main)
  server().listen(Number(process.env.GHOST_RPC_PORT || 19044), "127.0.0.1");
