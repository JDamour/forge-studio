/**
 * Export / import targets (spec §8):
 *   1. `.forge-studio-patch.json`  — the manifest alone (assets referenced by id)
 *   2. `.forge-studio-bundle.zip`  — manifest.json + assets/<id>.<ext> (fflate)
 *   3. `.glb`                 — full scene snapshot (built by the lab runtime via GLTFExporter)
 *   4. `apply-<patch>.ts`     — TypeScript that bakes the patch into a lab's scene.ts
 *
 * Everything here is pure (no DOM / IndexedDB) so it is unit-testable; callers
 * supply asset bytes.
 */

import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { assetExtension, parseManifestJson, serializeManifest } from "./manifest";
import { ACCENT_STRIPE_TARGETS, ROOM_SURFACE_TARGETS } from "./environment-presets";
import { starterKindOf } from "./starter-apparatus";
import type { AssetRecord, ScenePatchManifest } from "./types";

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 60) || "patch"
  );
}

export const exportFileNames = (m: ScenePatchManifest) => {
  const slug = slugify(m.name);
  return {
    json: `${slug}.forge-studio-patch.json`,
    zip: `${slug}.forge-studio-bundle.zip`,
    glb: `${slug}.glb`,
    ts: `apply-${slug}.ts`,
  };
};

/** Assets whose bytes must travel with the patch (procedural starters never do). */
export function binaryAssets(m: ScenePatchManifest): AssetRecord[] {
  return m.assets.filter(a => a.storage !== "procedural" && a.format !== "procedural");
}

export function bundleAssetPath(record: AssetRecord): string {
  return `assets/${record.id}.${assetExtension(record)}`;
}

// ─── ZIP bundle ──────────────────────────────────────────────────────────────

export interface BundleResult {
  bytes: Uint8Array;
  missing: string[];
}

/** Build a portable bundle. `loadAsset` returns the bytes for an asset id (or null when unavailable). */
export async function buildBundle(m: ScenePatchManifest, loadAsset: (id: string) => Promise<Uint8Array | null>): Promise<BundleResult> {
  const files: Zippable = { "manifest.json": strToU8(serializeManifest(m)) };
  const missing: string[] = [];
  for (const record of binaryAssets(m)) {
    const bytes = await loadAsset(record.id);
    if (!bytes) {
      missing.push(record.id);
      continue;
    }
    // Already-compressed formats are stored, text-ish ones deflated.
    const compressible = ["obj", "gltf", "fbx", "hdr"].includes(record.format);
    files[bundleAssetPath(record)] = [bytes, { level: compressible ? 6 : 0 }];
  }
  return { bytes: zipSync(files, { level: 6 }), missing };
}

export interface ImportedPatch {
  manifest: ScenePatchManifest;
  /** Asset bytes keyed by asset id (bundles only). */
  assets: Map<string, Uint8Array>;
}

/** Read a `.forge-studio-patch.json` or `.forge-studio-bundle.zip`. Throws with a readable message on failure. */
export function readPatchFile(fileName: string, bytes: Uint8Array): ImportedPatch {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK"
  if (!isZip) {
    const parsed = parseManifestJson(strFromU8(bytes));
    if (!parsed.ok) throw new Error(`${fileName}: ${parsed.errors.join("; ")}`);
    return { manifest: parsed.manifest, assets: new Map() };
  }
  const entries = unzipSync(bytes);
  const manifestEntry = entries["manifest.json"];
  if (!manifestEntry) throw new Error(`${fileName}: bundle has no manifest.json`);
  const parsed = parseManifestJson(strFromU8(manifestEntry));
  if (!parsed.ok) throw new Error(`${fileName}: ${parsed.errors.join("; ")}`);
  const assets = new Map<string, Uint8Array>();
  for (const record of binaryAssets(parsed.manifest)) {
    const data = entries[bundleAssetPath(record)];
    if (data) assets.set(record.id, data);
  }
  return { manifest: parsed.manifest, assets };
}

// ─── TypeScript code generation ──────────────────────────────────────────────

const json = (v: unknown) => JSON.stringify(v, null, 2);

function surfaceTargetsComment(): string {
  const rows = Object.entries(ROOM_SURFACE_TARGETS).map(([k, v]) => `//   ${k.padEnd(10)} → ${v.join(", ")}`);
  rows.push(`//   accents    → ${ACCENT_STRIPE_TARGETS.join(", ")}`);
  return rows.join("\n");
}

/**
 * Generate `apply-<patch>.ts`: typed patch data plus an `applyStudioPatch()`
 * function written with plain Three.js calls, ready to call at the end of a
 * lab's `buildLabScene()`.
 */
export function generatePatchTypeScript(m: ScenePatchManifest, options: { assetBaseUrl?: string } = {}): string {
  const base = options.assetBaseUrl ?? `/studio-patches/${m.id}/assets`;
  const usesStarter = m.customNodes.some(n => starterKindOf(n.assetId));
  const usesFiles = m.customNodes.some(n => !starterKindOf(n.assetId));
  const assetFiles = Object.fromEntries(binaryAssets(m).map(a => [a.id, { file: `${a.id}.${assetExtension(a)}`, format: a.format, name: a.name }]));
  const fnName = "applyStudioPatch";

  return `/**
 * ${m.name} — generated by ChemLab Scene Studio (Forge Studio)
 * Patch id: ${m.id} · target: ${m.targetLabRoute} · generated ${new Date().toISOString()}
 *
 * Bake this patch into a lab permanently:
 *   1. Copy the binary assets (from the .forge-studio-bundle.zip "assets/" folder)
 *      to public${base}/
 *   2. In lib/<lab>/scene.ts, at the end of buildLabScene():
 *        void ${fnName}({ scene, renderer, interactables, setBrightness, setShadows });
 *   3. Remove "?patch=${m.id}" from any links — the changes are now part of the lab.
 */

import * as THREE from "three";
${usesFiles || usesStarter ? `import { normalizeModel, parseModel } from "./model-loader";\n` : ""}import type { EnvironmentPatch, InteractableBinding, LightingPatch, MaterialOverride, RoomSurfaceId, TransformData, WaypointPatch } from "./types";
type LightConfig = LightingPatch["lights"][number];

const ASSET_BASE_URL = ${json(base)};
const ASSET_FILES: Record<string, { file: string; format: string; name: string }> = ${json(assetFiles)};

export const PATCH_ENVIRONMENT: EnvironmentPatch | null = ${json(m.environment ?? null)};

export const PATCH_LIGHTING: LightingPatch | null = ${json(m.lighting ?? null)};

/** Overrides of existing lab objects, keyed by Studio node key (name:/interactable:/path:). */
export const PATCH_NODE_OVERRIDES: Record<string, { visible?: boolean; transform?: Partial<TransformData>; materialOverride?: MaterialOverride; replacedByCustomNodeId?: string }> = ${json(
    Object.fromEntries(Object.entries(m.nodeOverrides).map(([k, { targetKey: _t, ...rest }]) => (void _t, [k, rest]))),
  )};

export const PATCH_CUSTOM_NODES: {
  id: string;
  name: string;
  assetId: string;
  transform: TransformData;
  visible: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  materialOverride?: MaterialOverride;
  interactable?: InteractableBinding;
}[] = ${json(m.customNodes.map(({ locked: _l, parentPath: _p, metadata: _m, ...n }) => (void _l, void _p, void _m, n)))};

/** Waypoint edits (diff against the lab's WAYPOINTS: replace entries by id, drop "deleted", append new). */
export const PATCH_WAYPOINTS: WaypointPatch[] = ${json(m.waypoints)};

export interface StudioPatchTarget {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  interactables: { id: string; label: string; mesh: THREE.Object3D; category: string; onClick?: () => void; walkDistance?: number }[];
  setBrightness?: (v: number) => void;
  setShadows?: (on: boolean) => void;
  /** Called when a custom apparatus with an interaction binding is clicked. */
  onInteract?: (binding: InteractableBinding, resolve: () => void) => void;
}

// Room surface name patterns:
${surfaceTargetsComment()}
const SURFACE_PATTERNS: Record<RoomSurfaceId, string[]> = ${json({ ...ROOM_SURFACE_TARGETS })};

const matches = (name: string, patterns: string[]) => patterns.some(p => (p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : name === p));

/** Resolve a Studio node key back to a scene object. */
function findByKey(scene: THREE.Scene, interactables: StudioPatchTarget["interactables"], key: string): THREE.Object3D | undefined {
  const [kind, ...rest] = key.split(":");
  const value = rest.join(":");
  if (kind === "name") return scene.getObjectByName(value);
  if (kind === "interactable") return interactables.find(i => i.id === value)?.mesh;
  if (kind === "path") {
    let o: THREE.Object3D | undefined = scene;
    for (const idx of value.split("/").map(Number)) o = o?.children[idx];
    return o;
  }
  return undefined;
}

/** Clone-then-modify: never mutates a material shared with other meshes. */
async function applyMaterial(root: THREE.Object3D, o: MaterialOverride, textures: Map<string, Promise<THREE.Texture>>) {
  const load = (id: string | null | undefined, srgb: boolean) => {
    if (!id || !ASSET_FILES[id]) return null;
    if (!textures.has(id)) textures.set(id, new THREE.TextureLoader().loadAsync(\`\${ASSET_BASE_URL}/\${ASSET_FILES[id].file}\`));
    return textures.get(id)!.then(t => {
      const c = t.clone();
      c.wrapS = c.wrapT = THREE.RepeatWrapping;
      c.repeat.set(...(o.uvRepeat ?? [1, 1]));
      c.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      c.needsUpdate = true;
      return c;
    });
  };
  const [map, normalMap, roughnessMap] = await Promise.all([load(o.mapAssetId, true), load(o.normalMapAssetId, false), load(o.roughnessMapAssetId, false)]);
  root.traverse(child => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    const apply = (src: THREE.Material) => {
      const m = src.clone() as THREE.MeshStandardMaterial;
      if (o.color && m.color) m.color.set(o.color);
      if (o.emissive && m.emissive) m.emissive.set(o.emissive);
      if (o.emissiveIntensity !== undefined) m.emissiveIntensity = o.emissiveIntensity;
      if (o.roughness !== undefined && "roughness" in m) m.roughness = o.roughness;
      if (o.metalness !== undefined && "metalness" in m) m.metalness = o.metalness;
      if (o.opacity !== undefined) { m.opacity = o.opacity; m.transparent = o.opacity < 1; }
      if (o.transparent !== undefined) m.transparent = o.transparent;
      if (o.wireframe !== undefined && "wireframe" in m) m.wireframe = o.wireframe;
      if (map && "map" in m) m.map = map;
      if (normalMap && "normalMap" in m) m.normalMap = normalMap;
      if (roughnessMap && "roughnessMap" in m) m.roughnessMap = roughnessMap;
      m.needsUpdate = true;
      return m;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(apply) : apply(mesh.material);
  });
}

function setTransform(o: THREE.Object3D, t: Partial<TransformData>) {
  if (t.position) o.position.set(...t.position);
  if (t.rotation) o.rotation.set(...t.rotation);
  if (t.scale) o.scale.set(...t.scale);
}

function makeLight(c: LightConfig): THREE.Light {
  switch (c.type) {
    case "point": return new THREE.PointLight(c.color, c.intensity, c.distance ?? 10, 1.2);
    case "spot": return new THREE.SpotLight(c.color, c.intensity, c.distance ?? 14, c.angle ?? Math.PI / 6, c.penumbra ?? 0.4, 1.2);
    case "directional": return new THREE.DirectionalLight(c.color, c.intensity);
    case "hemisphere": return new THREE.HemisphereLight(c.color, c.groundColor ?? "#8090a0", c.intensity);
    default: return new THREE.AmbientLight(c.color, c.intensity);
  }
}

export async function ${fnName}(target: StudioPatchTarget): Promise<void> {
  const { scene, renderer, interactables } = target;
  const textures = new Map<string, Promise<THREE.Texture>>();

  // ── Lighting ────────────────────────────────────────────────────────────────
  const lighting = PATCH_LIGHTING;
  if (lighting) {
    if (lighting.globalBrightness !== 1) target.setBrightness?.(lighting.globalBrightness);
    if (!lighting.shadowsEnabled) target.setShadows?.(false);
    const baseLights: THREE.Light[] = [];
    scene.traverse(o => { if ((o as THREE.Light).isLight) baseLights.push(o as THREE.Light); });
    for (const light of baseLights) {
      const cfg = lighting.lights.find(l => l.id.startsWith("base:") && findByKey(scene, interactables, l.id.slice(5)) === light);
      if (cfg) {
        light.visible = cfg.enabled;
        light.intensity = cfg.intensity;
        light.color.set(cfg.color);
        if (cfg.castShadow !== undefined) light.castShadow = cfg.castShadow;
      } else if (lighting.overrideBaseLights) {
        light.visible = false;
      }
    }
    for (const cfg of lighting.lights.filter(l => !l.id.startsWith("base:"))) {
      const light = makeLight(cfg);
      light.name = cfg.name;
      light.visible = cfg.enabled;
      if (cfg.position && !(light as THREE.AmbientLight).isAmbientLight) light.position.set(...cfg.position);
      if (cfg.castShadow) light.castShadow = true;
      scene.add(light);
      const aimed = light as THREE.SpotLight;
      if (aimed.target && cfg.target) {
        aimed.target.position.set(...cfg.target);
        scene.add(aimed.target);
      }
    }
  }

  // ── Environment ─────────────────────────────────────────────────────────────
  const env = PATCH_ENVIRONMENT;
  if (env) {
    renderer.toneMapping = ({ ACESFilmic: THREE.ACESFilmicToneMapping, Neutral: THREE.NeutralToneMapping, Reinhard: THREE.ReinhardToneMapping, Linear: THREE.LinearToneMapping } as Record<string, THREE.ToneMapping>)[env.toneMapping] ?? THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = env.toneMappingExposure;
    if (env.backgroundType === "gradient") {
      const canvas = document.createElement("canvas");
      canvas.width = 2;
      canvas.height = 256;
      const ctx = canvas.getContext("2d")!;
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, env.backgroundColor);
      g.addColorStop(1, env.backgroundColor2 ?? env.backgroundColor);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 2, 256);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      scene.background = tex;
    } else {
      scene.background = new THREE.Color(env.backgroundColor);
    }
    if (env.hdriAssetId && ASSET_FILES[env.hdriAssetId]) {
      const { file, format } = ASSET_FILES[env.hdriAssetId];
      const url = \`\${ASSET_BASE_URL}/\${file}\`;
      const hdr = format === "exr"
        ? await new (await import("three/examples/jsm/loaders/EXRLoader.js")).EXRLoader().loadAsync(url)
        : await new (await import("three/examples/jsm/loaders/HDRLoader.js")).HDRLoader().loadAsync(url);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromEquirectangular(hdr).texture;
      pmrem.dispose();
      if (env.backgroundType === "hdri" && env.useHdriAsBackground) scene.background = hdr;
      scene.environmentIntensity = env.environmentIntensity;
      scene.backgroundBlurriness = env.backgroundBlurriness;
    }
    scene.fog = env.fogEnabled ? new THREE.Fog(env.fogColor, env.fogNear, env.fogFar) : null;
    scene.traverse(o => { if (o.name.startsWith("floor-grid")) o.visible = env.showFloorGrid; });

    const surfaces = env.roomSurfaces ?? {};
    const jobs: Promise<void>[] = [];
    scene.traverse(o => {
      if (!(o as THREE.Mesh).isMesh) return;
      for (const [id, patterns] of Object.entries(SURFACE_PATTERNS) as [RoomSurfaceId, string[]][]) {
        const surface = surfaces[id];
        if (surface && matches(o.name, patterns)) jobs.push(applyMaterial(o, surface, textures));
      }
      const accent = surfaces.accentStripeColor;
      if (accent && matches(o.name, ${json(ACCENT_STRIPE_TARGETS)})) jobs.push(applyMaterial(o, { color: accent, emissive: accent }, textures));
    });
    await Promise.all(jobs);
  }

  // ── Existing-object overrides ───────────────────────────────────────────────
  for (const [key, o] of Object.entries(PATCH_NODE_OVERRIDES)) {
    const obj = findByKey(scene, interactables, key);
    if (!obj) { console.warn(\`[${fnName}] target not found: \${key}\`); continue; }
    if (o.transform) setTransform(obj, o.transform);
    if (o.visible !== undefined) obj.visible = o.visible;
    if (o.replacedByCustomNodeId) obj.visible = false;
    if (o.materialOverride) await applyMaterial(obj, o.materialOverride, textures);
  }

  // ── Custom apparatus ────────────────────────────────────────────────────────
  for (const node of PATCH_CUSTOM_NODES) {
    const root = new THREE.Group();
    root.name = node.name;
${
  usesFiles || usesStarter
    ? `    const file = ASSET_FILES[node.assetId];
    const data = file ? await (await fetch(\`\${ASSET_BASE_URL}/\${file.file}\`)).arrayBuffer() : null;
    const raw = await parseModel(data, (file?.format ?? "procedural") as Parameters<typeof parseModel>[1], node.assetId);
    root.add(normalizeModel(raw, { cast: node.castShadow, receive: node.receiveShadow }).model);`
    : `    // (no models in this patch)`
}
    setTransform(root, node.transform);
    root.visible = node.visible;
    if (node.materialOverride) await applyMaterial(root, node.materialOverride, textures);
    scene.add(root);
    const binding = node.interactable;
    if (binding?.enabled) {
      interactables.push({
        id: binding.interactableId,
        label: binding.label,
        mesh: root,
        category: binding.category,
        walkDistance: binding.walkDistance,
        onClick: () => target.onInteract?.(binding, () => void (root.visible = false)),
      });
    }
  }
}
`;
}
