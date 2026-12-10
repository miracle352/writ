import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Koios doesn't send CORS headers to browsers, so the page calls its own
// /koios path and the server forwards it. vercel.json does the same in production.
const koios = {
  "/koios": {
    target: "https://preprod.koios.rest",
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/koios/, "/api/v1"),
  },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: koios },
  preview: { port: 4173, proxy: koios },
});
