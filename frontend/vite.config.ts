import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import wasm from "vite-plugin-wasm";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { fileURLToPath } from "node:url";

// The SDK is linked from ../off-chain, so its polyfill imports must resolve here.
const shim = (name: string) =>
  fileURLToPath(new URL(`./node_modules/vite-plugin-node-polyfills/shims/${name}`, import.meta.url));

// Koios doesn't send CORS headers to browsers, so the page calls its own
// /koios path and the server forwards it. vercel.json does the same in production.
const koios = {
  "/koios": {
    target: "https://preprod.koios.rest",
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/koios/, "/api/v1"),
  },
};

// Locally, /chain goes to your Demeter port when DEMETER_BLOCKFROST_URL or
// DEMETER_API_KEY is set in .env.local (read here only, never bundled), the
// same as api/chain.ts does on Vercel.
function chainProxy(mode: string) {
  const env = loadEnv(mode, process.cwd(), "");
  const key = env.DEMETER_API_KEY?.trim();
  const base =
    env.DEMETER_BLOCKFROST_URL?.trim().replace(/\/+$/, "") ||
    (key ? `https://${key}.cardano-preprod.blockfrost-m1.dmtr.host` : "");
  if (!base) return {};
  return {
    "/chain": {
      target: base,
      changeOrigin: true,
      rewrite: (path: string) => path.replace(/^\/chain/, ""),
      headers: key ? { "dmtr-api-key": key, project_id: key } : undefined,
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), wasm(), nodePolyfills({ include: ["buffer", "process", "crypto", "stream", "util", "events"], globals: { Buffer: true, process: true } })],
  resolve: {
    dedupe: ["@meshsdk/core", "react", "react-dom"],
    alias: {
      "vite-plugin-node-polyfills/shims/buffer": shim("buffer"),
      "vite-plugin-node-polyfills/shims/process": shim("process"),
      "vite-plugin-node-polyfills/shims/global": shim("global"),
    },
  },
  optimizeDeps: { include: ["writ-off-chain"] },
  build: { target: "es2022", chunkSizeWarningLimit: 6000, commonjsOptions: { transformMixedEsModules: true, strictRequires: true } },
  server: { port: 5173, proxy: { ...koios, ...chainProxy(mode) } },
  preview: { port: 4173, proxy: { ...koios, ...chainProxy(mode) } },
}));
