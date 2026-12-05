import { resolve } from "node:path";
import { defineConfig } from "vite";

/** Builds dist/forge-attach.js — the self-contained zero-code attach script (bundles three). */
export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: false,
    sourcemap: false,
    lib: {
      entry: resolve(import.meta.dirname, "src/attach-entry.ts"),
      name: "ForgeStudioAttach",
      formats: ["iife"],
      fileName: () => "forge-attach.js",
    },
  },
});
