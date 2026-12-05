#!/usr/bin/env node
/** Run the Studio (4780) and the example app (4781) together: `npm run dev:all`. */
import { spawn } from "node:child_process";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const root = new URL("..", import.meta.url);
const procs = [
  ["studio ", ["run", "dev", "-w", "@forge-studio/studio"]],
  ["example", ["run", "dev", "-w", "@forge-studio/example-vanilla"]],
].map(([tag, args]) => {
  const child = spawn(npm, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
  const out = stream => stream.on("data", d => String(d).split(/\r?\n/).filter(Boolean).forEach(line => console.log(`[${tag}] ${line}`)));
  out(child.stdout);
  out(child.stderr);
  return child;
});
const stop = () => procs.forEach(p => p.kill());
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
