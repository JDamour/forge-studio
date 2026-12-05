/**
 * Zero-code attach proxy. Mirrors a running three.js app (any origin) on a
 * local port and injects dist/forge-attach.js as the first script of every
 * HTML page, so Forge Studio can edit it without touching its source.
 *
 * - Plain HTTP(S) requests are forwarded; HTML responses get the script tag.
 * - WebSocket upgrades (Vite/webpack HMR) are tunnelled untouched.
 * - CSP / X-Frame-Options are dropped so the Studio can frame the page.
 *
 * Dev tool only: it binds to 127.0.0.1 by default.
 */

import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ATTACH_FILE = resolve(here, "../dist/forge-attach.js");
const ATTACH_PATH = "/__forgeStudio/attach.js";
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);

function injectTag(config) {
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  return `<script>window.__FORGE_STUDIO_ATTACH__=Object.assign(${json},window.__FORGE_STUDIO_ATTACH__||{});</script><script src="${ATTACH_PATH}"></script>`;
}

export function injectIntoHtml(html, config) {
  const tag = injectTag(config);
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const doctype = /<!doctype[^>]*>/i.exec(html);
  if (doctype) return html.slice(0, doctype.index + doctype[0].length) + tag + html.slice(doctype.index + doctype[0].length);
  return tag + html;
}

/**
 * @param {{ target: string, port?: number, host?: string, studioOrigins?: string[], attachFile?: string, labId?: string, log?: (msg: string) => void }} options
 */
export function createAttachProxy(options) {
  let target = new URL(options.target);
  const host = options.host ?? "127.0.0.1";
  const attachFile = options.attachFile ?? DEFAULT_ATTACH_FILE;
  const log = options.log ?? (msg => console.log(`[forge-attach] ${msg}`));
  const config = { allowedOrigins: options.studioOrigins ?? [], labId: options.labId };

  const server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (url.split("?")[0] === ATTACH_PATH) {
      res.setHeader("content-type", "text/javascript; charset=utf-8");
      res.setHeader("cache-control", "no-store");
      if (!existsSync(attachFile)) {
        res.statusCode = 503;
        res.end(`console.error("[Forge Studio] attach script not built — run: npm run build:attach -w @forge-studio/sdk");`);
        return;
      }
      res.end(readFileSync(attachFile));
      return;
    }
    const proxyOrigin = `http://${req.headers.host ?? `${host}:${server.address()?.port}`}`;
    const headers = { ...req.headers, host: target.host, "accept-encoding": "identity" };
    for (const h of ["origin", "referer"]) {
      if (typeof headers[h] === "string") headers[h] = headers[h].replace(proxyOrigin, target.origin);
    }
    const lib = target.protocol === "https:" ? https : http;
    const upstream = lib.request(
      { protocol: target.protocol, hostname: target.hostname, port: target.port || (target.protocol === "https:" ? 443 : 80), method: req.method, path: url, headers },
      up => {
        const out = {};
        for (const [k, v] of Object.entries(up.headers)) {
          if (v === undefined || HOP.has(k)) continue;
          if (k === "content-security-policy" || k === "content-security-policy-report-only" || k === "x-frame-options") continue;
          out[k] = k === "location" && typeof v === "string" ? v.replace(target.origin, proxyOrigin) : v;
        }
        const type = String(up.headers["content-type"] ?? "");
        if (type.includes("text/html") && req.method !== "HEAD") {
          const chunks = [];
          up.on("data", c => chunks.push(c));
          up.on("end", () => {
            const html = injectIntoHtml(Buffer.concat(chunks).toString("utf8"), config);
            delete out["content-length"];
            delete out["etag"];
            out["cache-control"] = "no-store";
            res.writeHead(up.statusCode ?? 200, out);
            res.end(html);
          });
          return;
        }
        res.writeHead(up.statusCode ?? 200, out);
        up.pipe(res);
      },
    );
    upstream.on("error", err => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end(`Forge Studio attach proxy could not reach ${target.origin}: ${err.message}`);
    });
    req.pipe(upstream);
  });

  // WebSocket (HMR) tunnel
  server.on("upgrade", (req, socket, head) => {
    const port = Number(target.port || (target.protocol === "https:" ? 443 : 80));
    const up = target.protocol === "https:" ? tls.connect({ host: target.hostname, port, servername: target.hostname }) : net.connect({ host: target.hostname, port });
    up.on(target.protocol === "https:" ? "secureConnect" : "connect", () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i];
        const v = k.toLowerCase() === "host" ? target.host : k.toLowerCase() === "origin" ? target.origin : req.rawHeaders[i + 1];
        lines.push(`${k}: ${v}`);
      }
      up.write(lines.join("\r\n") + "\r\n\r\n");
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    const kill = () => {
      socket.destroy();
      up.destroy();
    };
    up.on("error", kill);
    socket.on("error", kill);
  });

  return {
    server,
    get target() {
      return target.origin;
    },
    setTarget(next) {
      target = new URL(next);
      log(`now proxying ${target.origin}`);
    },
    listen(port = options.port ?? 4790) {
      return new Promise((resolveListen, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          const url = `http://${host === "0.0.0.0" ? "localhost" : host}:${server.address().port}`;
          log(`${url} → ${target.origin}`);
          resolveListen(url);
        });
      });
    },
    close() {
      return new Promise(r => server.close(() => r()));
    },
  };
}
