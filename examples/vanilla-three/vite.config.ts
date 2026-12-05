import { resolve } from "node:path";
import { defineConfig } from "vite";

const sdk = resolve(import.meta.dirname, "../../packages/sdk/src");

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@forge-studio\/sdk$/, replacement: `${sdk}/index.ts` },
      { find: /^@forge-studio\/sdk\/(.*)$/, replacement: `${sdk}/$1` },
    ],
  },
  server: { port: 4781, strictPort: true },
  preview: { port: 4781, strictPort: true },
});
