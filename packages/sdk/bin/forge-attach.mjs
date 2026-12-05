#!/usr/bin/env node
/**
 * forge-attach <app-url> [--port 4790] [--studio <origin>] [--host 127.0.0.1]
 *
 * Opens a proxy that injects the Forge Studio attach script into a running three.js
 * app, then prints the URL to paste into Forge Studio's target bar.
 */
import { existsSync } from "node:fs";
import { createAttachProxy, DEFAULT_ATTACH_FILE } from "./attach-proxy.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args.splice(i, 2)[1] : fallback;
};
const port = Number(flag("port", "4790"));
const host = flag("host", "127.0.0.1");
const studio = flag("studio", "");
const target = args.find(a => !a.startsWith("--"));
if (!target || !/^https?:\/\//.test(target)) {
  console.log("usage: forge-attach <http://localhost:5173/your/page> [--port 4790] [--studio http://localhost:4780]");
  process.exit(target ? 1 : 0);
}
if (!existsSync(DEFAULT_ATTACH_FILE)) {
  console.warn("! dist/forge-attach.js is missing — run `npm run build:attach -w @forge-studio/sdk` first.");
}
const proxy = createAttachProxy({ target, port, host, studioOrigins: studio ? [studio] : [] });
const base = await proxy.listen(port);
const u = new URL(target);
console.log(`\n  Open this in Forge Studio:\n\n    ${base}${u.pathname}${u.search}\n`);
