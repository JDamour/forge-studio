/**
 * Dev-server API for Forge Studio (vite `npm run dev` only):
 *
 *   GET  /api/info                      → { dev: true, defaultRoot, attach }
 *   GET  /api/studio/patches?root=…     → patches saved under <root>/<id>/manifest.json
 *   POST /api/studio/patches            → multipart: root, manifest (JSON), asset:<id> files
 *   POST /api/attach  { target }        → start / retarget the zero-code attach proxy
 *
 * `root` is an absolute folder (e.g. your app's public/studio-patches) so a
 * saved patch lands inside the project you are editing; it defaults to this
 * app's public/studio-patches. Writes require the custom `x-forge-studio` header and
 * a same-origin request, so other websites cannot drive them (CSRF).
 * The desktop (Tauri) build does the same through native commands instead.
 */

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import type { Plugin } from "vite";
import { assetExtension, serializeManifest, validateManifest } from "../../packages/sdk/src/manifest";
// @ts-expect-error — plain ESM module without type declarations
import { createAttachProxy } from "../../packages/sdk/bin/attach-proxy.mjs";

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_ASSET_BYTES = 64 * 1024 * 1024;
const ATTACH_PORT = 4790;

type AttachProxy = { setTarget(t: string): void; listen(port: number): Promise<string>; target: string };

function json(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

function resolveRoot(raw: string | null | undefined, fallback: string): string | null {
  const root = raw && raw.trim() ? raw.trim() : fallback;
  if (!path.isAbsolute(root)) return null;
  return path.resolve(root);
}

function toWebRequest(req: IncomingMessage): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  return new Request(`http://localhost${req.url}`, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : (Readable.toWeb(req) as ReadableStream),
    duplex: "half",
  } as RequestInit);
}

export function forgeStudioDevApi(options: { defaultRoot: string; studioOrigins: () => string[] }): Plugin {
  let proxy: AttachProxy | null = null;
  let proxyUrl: string | null = null;

  const isTrusted = (req: IncomingMessage) => {
    if (req.headers["x-forge-studio"] !== "1") return false;
    const origin = req.headers.origin;
    return !origin || options.studioOrigins().includes(origin);
  };

  return {
    name: "forge-studio-dev-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        try {
          if (url.pathname === "/api/info") return json(res, 200, { dev: true, defaultRoot: options.defaultRoot, attach: proxyUrl ? { url: proxyUrl, target: proxy?.target } : null });

          if (url.pathname === "/api/attach" && req.method === "POST") {
            if (!isTrusted(req)) return json(res, 403, { error: "Forbidden" });
            const body = (await toWebRequest(req).json().catch(() => null)) as { target?: string } | null;
            let target: URL;
            try {
              target = new URL(body?.target ?? "");
              if (!/^https?:$/.test(target.protocol)) throw new Error("bad protocol");
            } catch {
              return json(res, 400, { error: "target must be an http(s) URL" });
            }
            if (!proxy) {
              proxy = createAttachProxy({ target: target.origin, port: ATTACH_PORT, studioOrigins: options.studioOrigins(), log: (m: string) => server.config.logger.info(`[forge-attach] ${m}`) }) as AttachProxy;
              proxyUrl = await proxy.listen(ATTACH_PORT);
            } else if (proxy.target !== target.origin) {
              proxy.setTarget(target.origin);
            }
            return json(res, 200, { proxyUrl, target: target.origin });
          }

          if (url.pathname === "/api/studio/patches" && req.method === "GET") {
            const root = resolveRoot(url.searchParams.get("root"), options.defaultRoot);
            if (!root) return json(res, 400, { error: "root must be an absolute folder path" });
            let dirs: string[] = [];
            try {
              dirs = (await readdir(root, { withFileTypes: true })).filter(d => d.isDirectory() && SAFE_ID.test(d.name)).map(d => d.name);
            } catch {
              return json(res, 200, { root, patches: [], writable: true });
            }
            const patches = [];
            for (const dir of dirs) {
              try {
                const v = validateManifest(JSON.parse(await readFile(path.join(root, dir, "manifest.json"), "utf8")));
                if (v.ok && v.manifest.id === dir) patches.push({ id: v.manifest.id, name: v.manifest.name, targetLabRoute: v.manifest.targetLabRoute, updatedAt: v.manifest.updatedAt });
              } catch {
                /* skip unreadable entries */
              }
            }
            patches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            return json(res, 200, { root, patches, writable: true });
          }

          if (url.pathname === "/api/studio/patches" && req.method === "POST") {
            if (!isTrusted(req)) return json(res, 403, { error: "Forbidden" });
            const form = await toWebRequest(req).formData().catch(() => null);
            if (!form) return json(res, 400, { error: "Expected multipart/form-data" });
            const root = resolveRoot(form.get("root") as string | null, options.defaultRoot);
            if (!root) return json(res, 400, { error: "root must be an absolute folder path" });
            const raw = form.get("manifest");
            if (typeof raw !== "string") return json(res, 400, { error: 'Missing "manifest" field' });
            let parsed: unknown;
            try {
              parsed = JSON.parse(raw);
            } catch {
              return json(res, 400, { error: "manifest is not valid JSON" });
            }
            const v = validateManifest(parsed);
            if (!v.ok) return json(res, 400, { error: "Invalid manifest", details: v.errors });
            const manifest = v.manifest;
            if (!SAFE_ID.test(manifest.id)) return json(res, 400, { error: "Invalid patch id" });
            const dir = path.join(root, manifest.id);
            if (!dir.startsWith(root + path.sep)) return json(res, 400, { error: "Invalid patch id" });
            await mkdir(path.join(dir, "assets"), { recursive: true });
            const written: string[] = [];
            const skipped: string[] = [];
            for (const record of manifest.assets) {
              if (record.storage === "procedural" || record.format === "procedural") continue;
              const file = form.get(`asset:${record.id}`);
              if (!SAFE_ID.test(record.id) || !/^[a-z0-9]{2,5}$/.test(assetExtension(record)) || !(file instanceof Blob)) {
                skipped.push(record.id);
                continue;
              }
              if (file.size > MAX_ASSET_BYTES) return json(res, 413, { error: `Asset ${record.id} exceeds 64 MB` });
              const name = `${record.id}.${assetExtension(record)}`;
              await writeFile(path.join(dir, "assets", name), Buffer.from(await file.arrayBuffer()));
              written.push(name);
            }
            await writeFile(path.join(dir, "manifest.json"), serializeManifest(manifest), "utf8");
            return json(res, 200, { ok: true, id: manifest.id, path: path.join(dir, "manifest.json"), assets: written, skipped });
          }
        } catch (error) {
          return json(res, 500, { error: error instanceof Error ? error.message : String(error) });
        }
        next();
      });
    },
  };
}
