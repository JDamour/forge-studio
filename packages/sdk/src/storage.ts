/**
 * IndexedDB persistence for Scene Studio (database `forge-studio-v1`).
 *
 *  - `patches`: ScenePatchManifest keyed by `id`
 *  - `assets`:  { id, record: AssetRecord, blob: Blob } keyed by `id`
 *
 * The Studio (/studio) and the labs (/labs/*) are same-origin, so a lab opened
 * with `?patch=<id>` reads the exact same database. All functions are safe to
 * import during SSR; they only touch `indexedDB` when called in the browser.
 */

import type { AssetRecord, ScenePatchManifest } from "./types.js";

export const STUDIO_DB_NAME = "forge-studio-v1";
const DB_VERSION = 1;
const PATCHES = "patches";
const ASSETS = "assets";

interface StoredAsset {
  id: string;
  record: AssetRecord;
  blob: Blob;
}

export function isIndexedDbAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) return Promise.reject(new Error("IndexedDB is not available in this environment"));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(STUDIO_DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PATCHES)) db.createObjectStore(PATCHES, { keyPath: "id" });
      if (!db.objectStoreNames.contains(ASSETS)) db.createObjectStore(ASSETS, { keyPath: "id" });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error("Failed to open IndexedDB"));
    };
  });
  return dbPromise;
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

async function withStore<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  const tx = db.transaction(store, mode);
  const result = await promisify(run(tx.objectStore(store)));
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
  return result;
}

// ─── Patches ─────────────────────────────────────────────────────────────────

export async function savePatch(manifest: ScenePatchManifest): Promise<void> {
  // Structured clone strips functions/prototypes; JSON round-trip guarantees a plain object.
  const plain = JSON.parse(JSON.stringify(manifest)) as ScenePatchManifest;
  await withStore(PATCHES, "readwrite", s => s.put(plain));
}

export async function getPatch(id: string): Promise<ScenePatchManifest | null> {
  const result = await withStore<ScenePatchManifest | undefined>(PATCHES, "readonly", s => s.get(id));
  return result ?? null;
}

export async function listPatches(): Promise<ScenePatchManifest[]> {
  const all = await withStore<ScenePatchManifest[]>(PATCHES, "readonly", s => s.getAll());
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deletePatch(id: string): Promise<void> {
  await withStore(PATCHES, "readwrite", s => s.delete(id));
}

// ─── Assets ──────────────────────────────────────────────────────────────────

export async function saveAsset(record: AssetRecord, blob: Blob): Promise<void> {
  const stored: StoredAsset = { id: record.id, record: { ...record, storage: "indexeddb" }, blob };
  await withStore(ASSETS, "readwrite", s => s.put(stored));
}

export async function updateAssetRecord(record: AssetRecord): Promise<void> {
  const existing = await withStore<StoredAsset | undefined>(ASSETS, "readonly", s => s.get(record.id));
  if (!existing) return;
  await withStore(ASSETS, "readwrite", s => s.put({ ...existing, record }));
}

export async function getAsset(id: string): Promise<{ record: AssetRecord; blob: Blob } | null> {
  const stored = await withStore<StoredAsset | undefined>(ASSETS, "readonly", s => s.get(id));
  return stored ? { record: stored.record, blob: stored.blob } : null;
}

export async function listAssets(): Promise<AssetRecord[]> {
  const all = await withStore<StoredAsset[]>(ASSETS, "readonly", s => s.getAll());
  return all.map(a => a.record).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteAsset(id: string): Promise<void> {
  await withStore(ASSETS, "readwrite", s => s.delete(id));
}

/** SHA-256 hex digest (used to de-duplicate re-imported files). */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string | undefined> {
  if (typeof crypto === "undefined" || !crypto.subtle) return undefined;
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}
