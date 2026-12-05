/**
 * Platform services: the same UI runs as a web app (Vite dev server / static
 * build) and inside the Tauri desktop shell. Everything that touches the disk
 * goes through here.
 *
 *   web (dev)    downloads via <a download>; project writes via the dev API
 *   web (static) downloads only
 *   desktop      native save / folder dialogs; writes via Rust commands
 */

import { serializeManifest } from "@forge-studio/sdk/manifest";
import type { AssetRecord, ScenePatchManifest } from "@forge-studio/sdk/types";

export function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Name of the viewport <iframe> while zero-code attach is on. The desktop shell
 * injects the attach script into frames with this name (src-tauri/src/main.rs).
 */
export const ATTACH_FRAME_NAME = "forge-attach";

/** Zero-code attach without the dev-server proxy: the desktop webview injects the script itself. */
export function hasNativeAttach(): boolean {
  return isDesktop();
}

export interface DevInfo {
  dev: true;
  defaultRoot: string;
  attach: { url: string; target: string } | null;
}

let devInfo: Promise<DevInfo | null> | null = null;
/** Info from the Vite dev API, or null in static / desktop builds. */
export function getDevInfo(): Promise<DevInfo | null> {
  devInfo ??= isDesktop()
    ? Promise.resolve(null)
    : fetch("/api/info")
        .then(r => (r.ok && (r.headers.get("content-type") ?? "").includes("json") ? (r.json() as Promise<DevInfo>) : null))
        .catch(() => null);
  return devInfo;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args as never, options);
}

function toBytes(data: BlobPart | Uint8Array | ArrayBuffer | string): Promise<Uint8Array> {
  if (typeof data === "string") return Promise.resolve(new TextEncoder().encode(data));
  if (data instanceof Uint8Array) return Promise.resolve(data);
  if (data instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(data));
  return new Blob([data]).arrayBuffer().then(b => new Uint8Array(b));
}

/** Save a generated file: native "Save as…" on desktop, a browser download on the web. */
export async function saveFile(data: BlobPart | Uint8Array | ArrayBuffer | string, fileName: string, mime: string): Promise<string | null> {
  if (isDesktop()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".") + 1) : "";
    const path = await save({ defaultPath: fileName, filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [] });
    if (!path) return null;
    await invoke("write_file", await toBytes(data), { headers: { "x-path": encodeURIComponent(path) } });
    return path;
  }
  const blob = new Blob([data instanceof Uint8Array ? (data as BlobPart) : data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return fileName;
}

/** Native folder picker (desktop only). */
export async function pickFolder(defaultPath?: string): Promise<string | null> {
  if (!isDesktop()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({ directory: true, multiple: false, defaultPath });
  return typeof picked === "string" ? picked : null;
}

export interface ProjectPatchSummary {
  id: string;
  name: string;
  targetLabRoute: string;
  updatedAt: string;
}

/** Can this build write patches into a project folder? */
export async function canWriteProject(): Promise<boolean> {
  return isDesktop() || !!(await getDevInfo());
}

export async function defaultProjectRoot(): Promise<string> {
  if (isDesktop()) return "";
  return (await getDevInfo())?.defaultRoot ?? "";
}

export async function listProjectPatches(root: string): Promise<ProjectPatchSummary[]> {
  if (isDesktop()) {
    if (!root) return [];
    return invoke<ProjectPatchSummary[]>("list_patches", { root }).catch(() => []);
  }
  if (!(await getDevInfo())) return [];
  const res = await fetch(`/api/studio/patches?root=${encodeURIComponent(root)}`).catch(() => null);
  if (!res?.ok) return [];
  return ((await res.json()) as { patches: ProjectPatchSummary[] }).patches;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Write `<root>/<patch id>/manifest.json` + `assets/<asset id>.<ext>`.
 * Returns the manifest path and the ids of assets that were unavailable.
 */
export async function writePatchToProject(
  root: string,
  manifest: ScenePatchManifest,
  assets: { record: AssetRecord; blob: Blob }[],
  missing: string[],
): Promise<{ path: string; skipped: string[] }> {
  if (!SAFE_ID.test(manifest.id)) throw new Error("Invalid patch id");
  if (isDesktop()) {
    if (!root) throw new Error("Choose a project folder first");
    const sep = root.includes("\\") ? "\\" : "/";
    const dir = `${root.replace(/[\/]+$/, "")}${sep}${manifest.id}`;
    for (const { record, blob } of assets) {
      const { assetExtension } = await import("@forge-studio/sdk/manifest");
      await invoke("write_file", new Uint8Array(await blob.arrayBuffer()), { headers: { "x-path": encodeURIComponent(`${dir}${sep}assets${sep}${record.id}.${assetExtension(record)}`) } });
    }
    const path = `${dir}${sep}manifest.json`;
    await invoke("write_file", new TextEncoder().encode(serializeManifest(manifest)), { headers: { "x-path": encodeURIComponent(path) } });
    return { path, skipped: missing };
  }
  const form = new FormData();
  form.set("root", root);
  form.set("manifest", serializeManifest(manifest));
  for (const { record, blob } of assets) form.set(`asset:${record.id}`, blob, record.id);
  const res = await fetch("/api/studio/patches", { method: "POST", body: form, headers: { "x-forge-studio": "1" } });
  const body = (await res.json().catch(() => ({}))) as { error?: string; path?: string; skipped?: string[] };
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return { path: body.path ?? root, skipped: [...missing, ...(body.skipped ?? [])] };
}

/** Start (or retarget) the dev-server attach proxy for a cross-origin app. */
export async function startAttachProxy(targetOrigin: string): Promise<string | null> {
  if (!(await getDevInfo())) return null;
  const res = await fetch("/api/attach", { method: "POST", headers: { "content-type": "application/json", "x-forge-studio": "1" }, body: JSON.stringify({ target: targetOrigin }) }).catch(() => null);
  if (!res?.ok) return null;
  return ((await res.json()) as { proxyUrl: string }).proxyUrl;
}
