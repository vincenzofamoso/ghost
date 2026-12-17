import { defineConfig } from "vite";
export default defineConfig({
  base: "./",
  server: { host: "127.0.0.1", port: 19041, strictPort: true },
  preview: { host: "127.0.0.1", port: 19042, strictPort: true },
  worker: { format: "es" },
  build: { target: "es2022" },
});
