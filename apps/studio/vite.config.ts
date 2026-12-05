import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { forgeStudioDevApi } from "./dev-api";

const PORT = 4780;
const sdk = resolve(import.meta.dirname, "../../packages/sdk/src");

// Tauri sets TAURI_ENV_* while running `tauri dev` / `tauri build`.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [
    react(),
    forgeStudioDevApi({
      defaultRoot: resolve(import.meta.dirname, "public/studio-patches"),
      studioOrigins: () => [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`, "tauri://localhost", "http://tauri.localhost"],
    }),
  ],
  resolve: {
    alias: [
      { find: /^@forge-studio\/sdk$/, replacement: `${sdk}/index.ts` },
      { find: /^@forge-studio\/sdk\/(.*)$/, replacement: `${sdk}/$1` },
      { find: /^@\//, replacement: `${resolve(import.meta.dirname, "src")}/` },
    ],
  },
  clearScreen: false,
  server: {
    port: PORT,
    strictPort: true,
    host: host || "localhost",
    hmr: host ? { protocol: "ws", host, port: PORT + 1 } : undefined,
    watch: { ignored: ["**/src-tauri/**", "**/public/studio-patches/**"] },
  },
  preview: { port: PORT, strictPort: true },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "es2022",
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, "index.html"), sandbox: resolve(import.meta.dirname, "sandbox.html") },
    },
  },
});
