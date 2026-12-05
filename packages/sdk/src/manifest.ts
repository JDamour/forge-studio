/**
 * Pure helpers for ScenePatchManifest: creation, validation, (de)serialization,
 * waypoint merging and asset bookkeeping. No DOM / Three.js dependencies so it
 * is fully unit-testable (lib/studio/studio.test.ts).
 */

import {
  PATCH_SCHEMA_VERSION,
  type AssetFormat,
  type AssetRecord,
  type CustomApparatusNode,
  type InteractableBinding,
  type ScenePatchManifest,
  type TransformData,
  type Vec3,
  type WaypointPatch,
} from "./types.js";

export function makeId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${rand}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function identityTransform(position: Vec3 = [0, 0, 0]): TransformData {
  return { position: [...position] as Vec3, rotation: [0, 0, 0], scale: [1, 1, 1] };
}

export function createEmptyManifest(targetLabRoute: string, targetUrl?: string, name = "Untitled patch"): ScenePatchManifest {
  const ts = nowIso();
  return {
    schemaVersion: PATCH_SCHEMA_VERSION,
    id: makeId("patch"),
    name,
    targetLabRoute,
    targetUrl,
    createdAt: ts,
    updatedAt: ts,
    customNodes: [],
    nodeOverrides: {},
    waypoints: [],
    assets: [],
  };
}

export function touchManifest(manifest: ScenePatchManifest): ScenePatchManifest {
  return { ...manifest, updatedAt: nowIso() };
}

/** Stable, human-diffable JSON (2-space indent, trailing newline). */
export function serializeManifest(manifest: ScenePatchManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export type ValidationResult = { ok: true; manifest: ScenePatchManifest } | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === "number" && Number.isFinite(n));

function validateTransform(t: unknown, where: string, errors: string[]) {
  if (!isObj(t)) {
    errors.push(`${where}.transform must be an object`);
    return;
  }
  for (const key of ["position", "rotation", "scale"] as const) {
    if (!isVec3(t[key])) errors.push(`${where}.transform.${key} must be [number, number, number]`);
  }
}

/** Validate untrusted JSON (imported files, disk API, IndexedDB) into a manifest. */
export function validateManifest(raw: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(raw)) return { ok: false, errors: ["Manifest must be a JSON object"] };
  if (raw.schemaVersion !== PATCH_SCHEMA_VERSION) errors.push(`Unsupported schemaVersion ${String(raw.schemaVersion)} (expected ${PATCH_SCHEMA_VERSION})`);
  for (const key of ["id", "name", "targetLabRoute", "createdAt", "updatedAt"] as const) {
    if (typeof raw[key] !== "string" || !(raw[key] as string).length) errors.push(`${key} must be a non-empty string`);
  }
  if (typeof raw.id === "string" && !/^[A-Za-z0-9_-]{1,80}$/.test(raw.id)) errors.push("id may only contain letters, digits, '_' and '-'");
  if (!Array.isArray(raw.customNodes)) errors.push("customNodes must be an array");
  else
    raw.customNodes.forEach((node, i) => {
      const where = `customNodes[${i}]`;
      if (!isObj(node)) return errors.push(`${where} must be an object`);
      if (typeof node.id !== "string") errors.push(`${where}.id must be a string`);
      if (typeof node.assetId !== "string") errors.push(`${where}.assetId must be a string`);
      validateTransform(node.transform, where, errors);
    });
  if (!isObj(raw.nodeOverrides)) errors.push("nodeOverrides must be an object");
  if (!Array.isArray(raw.waypoints)) errors.push("waypoints must be an array");
  else
    raw.waypoints.forEach((wp, i) => {
      if (!isObj(wp) || typeof wp.id !== "string" || !isVec3(wp.position)) errors.push(`waypoints[${i}] needs id and position`);
    });
  if (!Array.isArray(raw.assets)) errors.push("assets must be an array");
  if (errors.length) return { ok: false, errors };
  return { ok: true, manifest: raw as unknown as ScenePatchManifest };
}

export function parseManifestJson(text: string): ValidationResult {
  try {
    return validateManifest(JSON.parse(text));
  } catch (error) {
    return { ok: false, errors: [`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }
}

/**
 * Merge a patch's waypoint list on top of the lab's base waypoints:
 *  - same id as a base waypoint → override (or remove when `deleted`)
 *  - new id → appended in patch order
 */
export function mergeWaypoints(base: WaypointPatch[], patch: WaypointPatch[]): WaypointPatch[] {
  const byId = new Map(patch.map(wp => [wp.id, wp]));
  const merged: WaypointPatch[] = [];
  for (const wp of base) {
    const override = byId.get(wp.id);
    if (!override) merged.push(wp);
    else if (!override.deleted) merged.push({ ...wp, ...override });
  }
  const baseIds = new Set(base.map(wp => wp.id));
  for (const wp of patch) if (!baseIds.has(wp.id) && !wp.deleted) merged.push(wp);
  return merged;
}

/** Inverse of mergeWaypoints: diff an edited list against the base into a minimal patch. */
export function diffWaypoints(base: WaypointPatch[], edited: WaypointPatch[]): WaypointPatch[] {
  const editedById = new Map(edited.map(wp => [wp.id, wp]));
  const out: WaypointPatch[] = [];
  for (const wp of base) {
    const e = editedById.get(wp.id);
    if (!e) out.push({ ...wp, deleted: true });
    else if (JSON.stringify(stripDeleted(e)) !== JSON.stringify(stripDeleted(wp))) out.push(stripDeleted(e));
  }
  const baseIds = new Set(base.map(wp => wp.id));
  for (const wp of edited) if (!baseIds.has(wp.id)) out.push(stripDeleted(wp));
  return out;
}

function stripDeleted(wp: WaypointPatch): WaypointPatch {
  const { deleted: _deleted, ...rest } = wp;
  void _deleted;
  return { ...rest, lookAt: rest.lookAt ?? undefined };
}

/** Asset ids referenced anywhere in the manifest (nodes, textures, HDRI). */
export function collectReferencedAssetIds(manifest: ScenePatchManifest): Set<string> {
  const ids = new Set<string>();
  const addMat = (m?: { mapAssetId?: string | null; normalMapAssetId?: string | null; roughnessMapAssetId?: string | null }) => {
    if (!m) return;
    if (m.mapAssetId) ids.add(m.mapAssetId);
    if (m.normalMapAssetId) ids.add(m.normalMapAssetId);
    if (m.roughnessMapAssetId) ids.add(m.roughnessMapAssetId);
  };
  manifest.customNodes.forEach(n => {
    ids.add(n.assetId);
    addMat(n.materialOverride);
  });
  Object.values(manifest.nodeOverrides).forEach(o => addMat(o.materialOverride));
  const env = manifest.environment;
  if (env?.hdriAssetId) ids.add(env.hdriAssetId);
  if (env?.roomSurfaces) {
    const rs = env.roomSurfaces;
    [rs.floor, rs.walls, rs.ceiling, rs.benchTop, rs.benchEdge].forEach(addMat);
  }
  return ids;
}

/** Keep manifest.assets in sync with what the manifest actually references. */
export function syncManifestAssets(manifest: ScenePatchManifest, known: AssetRecord[]): ScenePatchManifest {
  const referenced = collectReferencedAssetIds(manifest);
  const byId = new Map<string, AssetRecord>();
  [...manifest.assets, ...known].forEach(a => byId.set(a.id, stripThumb(a)));
  const assets = [...referenced].map(id => byId.get(id)).filter((a): a is AssetRecord => !!a);
  return { ...manifest, assets };
}

function stripThumb(a: AssetRecord): AssetRecord {
  const { thumbnailDataUrl: _thumb, ...rest } = a;
  void _thumb;
  return rest;
}

const EXT_FORMATS: Record<string, AssetFormat> = {
  glb: "glb",
  gltf: "gltf",
  obj: "obj",
  fbx: "fbx",
  hdr: "hdr",
  exr: "exr",
  png: "png",
  jpg: "jpg",
  jpeg: "jpg",
  webp: "webp",
};

export function detectAssetFormat(fileName: string): AssetFormat | null {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  return EXT_FORMATS[ext] ?? null;
}

export function isModelFormat(format: AssetFormat): boolean {
  return format === "glb" || format === "gltf" || format === "obj" || format === "fbx" || format === "procedural";
}

export function isHdriFormat(format: AssetFormat): boolean {
  return format === "hdr" || format === "exr";
}

export function isTextureFormat(format: AssetFormat): boolean {
  return format === "png" || format === "jpg" || format === "webp";
}

export function assetExtension(record: AssetRecord): string {
  return record.format === "procedural" ? "json" : record.format;
}

export function mimeForFormat(format: AssetFormat): string {
  switch (format) {
    case "glb":
      return "model/gltf-binary";
    case "gltf":
      return "model/gltf+json";
    case "png":
      return "image/png";
    case "jpg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "hdr":
      return "image/vnd.radiance";
    case "exr":
      return "image/x-exr";
    default:
      return "application/octet-stream";
  }
}

export function defaultBinding(node: Pick<CustomApparatusNode, "id" | "name">): InteractableBinding {
  return {
    enabled: true,
    interactableId: `custom-${node.id}`,
    label: node.name,
    category: "object",
    hoverGlow: true,
    walkDistance: 1.5,
    action: { type: "inspect", title: node.name, description: "" },
  };
}

/** Deep-ish structural equality via JSON (manifests are plain data). */
export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
