import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
const proxy = {
  "^/rpc\\?network=devnet-1$": {
    target: "https://rpc.hegota-devnet-1.ethpandaops.io",
    changeOrigin: true,
    headers: { "X-ERPC-Use-Upstream": "*reth*" },
    rewrite: () => "/",
  },
  "/rpc": {
    target: "https://rpc.hegota-devnet-0.ethpandaops.io",
    changeOrigin: true,
    headers: { "X-ERPC-Use-Upstream": "*reth*" },
    rewrite: () => "/",
  },
};
export default defineConfig({
  base: "./",
  server: { host: "127.0.0.1", port: 19041, strictPort: true, proxy },
  preview: { host: "127.0.0.1", port: 19042, strictPort: true, proxy },
  worker: { format: "es" },
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        devnet1: fileURLToPath(new URL("./devnet1.html", import.meta.url)),
        lab: fileURLToPath(new URL("./lab.html", import.meta.url)),
        docs: fileURLToPath(new URL("./docs.html", import.meta.url)),
      },
    },
  },
});
