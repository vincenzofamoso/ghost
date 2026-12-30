import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { nodePolyfills } from "vite-plugin-node-polyfills";
const polyfills = () =>
  nodePolyfills({
    globals: { Buffer: true, global: true, process: true },
    protocolImports: true,
    overrides: {
      vm: fileURLToPath(
        new URL("./src/railgun-vm-unavailable.mjs", import.meta.url),
      ),
    },
  });
export default defineConfig({
  base: "./",
  plugins: [polyfills()],
  worker: {
    format: "es",
    plugins: () => [polyfills()],
    rollupOptions: { output: { minifyInternalExports: false } },
  },
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        devnet1: fileURLToPath(new URL("./devnet1.html", import.meta.url)),
        wallet: fileURLToPath(new URL("./wallet.html", import.meta.url)),
        offscreen: fileURLToPath(new URL("./offscreen.html", import.meta.url)),
        background: fileURLToPath(
          new URL("./src/background.mjs", import.meta.url),
        ),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === "background"
            ? "background.js"
            : "assets/[name]-[hash].js",
      },
    },
  },
});
