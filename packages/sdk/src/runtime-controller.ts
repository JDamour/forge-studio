
/**
 * In-iframe Studio runtime (spec §5). Loaded lazily by registerStudioBridge()
 * only when the lab URL carries `?studio=1` (editor + bridge) or `?patch=<id>`
 * (standalone patch playback, no editor).
 *
 * Edit mode isolation: a transparent overlay is laid over the lab canvas, so
 * OrbitControls/TransformControls/picking receive every pointer event and the
 * lab's own click-to-move handlers receive none. Rendering swaps the lab camera
 * for a dedicated editor camera by wrapping renderer.render — the lab's
 * handles.camera is never touched.
 */

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import {
  BridgeEndpoint,
  createPortTransport,
  isBridgeEnvelope,
  nextMessageId,
  withTransfer,
  DEFAULT_STUDIO_ORIGINS,
  type LabBridge,
  type ResolvedStudioOptions,
  type StudioUrlFlags,
  type StudioWaypointLike,
} from "./bridge.js";
import { createEmptyManifest } from "./manifest.js";
import { summarizeMaterial } from "./materials.js";
import { PatchRunner, readTransform, writeTransform } from "./patch-runner.js";
import { CUSTOM_ID, CUSTOM_LIGHT_ID, INTERNAL, isInternal, KEY, labelFor, markInternal, PICK_KEY, SceneIndex } from "./scene-index.js";
import { getAsset, getPatch } from "./storage.js";
import { setDracoDecoderPath } from "./model-loader.js";
import { showDefaultInteraction } from "./default-interactions.js";
import {
  HANDSHAKE_CONNECT,
  HANDSHAKE_HELLO,
  STUDIO_CHANNEL,
  type BaseLightInfo,
  type CameraPreset,
  type EditorMode,
  type GizmoMode,
  type GizmoSpace,
  type LabCapabilities,
  type LightType,
  type PerformanceStats,
  type ScenePatchManifest,
  type SelectionInfo,
  type StudioReadyPayload,
  type TransformData,
  type Vec3,
  type WaypointPatch,
} from "./types.js";
import { validateManifest } from "./manifest.js";

const round = (n: number) => Math.round(n * 10000) / 10000;
const v3 = (v: THREE.Vector3): Vec3 => [round(v.x), round(v.y), round(v.z)];

export function waypointToPatch(wp: StudioWaypointLike): WaypointPatch {
  return { id: wp.id, label: wp.label, icon: wp.icon ?? "📍", position: v3(wp.position), lookAt: wp.lookAt ? v3(wp.lookAt) : undefined };
}

export function patchToWaypoint(wp: WaypointPatch): StudioWaypointLike {
  return {
    id: wp.id,
    label: wp.label,
    icon: wp.icon,
    position: new THREE.Vector3(...wp.position),
    lookAt: wp.lookAt ? new THREE.Vector3(...wp.lookAt) : undefined,
  };
}

export function lightTypeOf(light: THREE.Light): LightType | null {
  if ((light as THREE.AmbientLight).isAmbientLight) return "ambient";
  if ((light as THREE.HemisphereLight).isHemisphereLight) return "hemisphere";
  if ((light as THREE.DirectionalLight).isDirectionalLight) return "directional";
  if ((light as THREE.SpotLight).isSpotLight) return "spot";
  if ((light as THREE.PointLight).isPointLight) return "point";
  return null;
}

export { PICK_KEY };

function editCss(extraSelectors: string[] = []): string {
  const hide = ["[data-studio-hud]", ".chem-topbar", ".chem-sidebar", ".chem-bottompanel", ".chem-canvas-bg ~ *", ...extraSelectors]
    .map(sel => `html[data-studio-edit="true"] ${sel}`)
    .join(",\n");
  return `html[data-studio="true"] [data-studio-hud="intro"] { display: none !important; }\n${hide} { display: none !important; }\n`;
}

export type CameraPresetMap = Record<CameraPreset, { position: Vec3; target: Vec3 }>;

/**
 * Editor camera presets framed on the scene's content. Ignores internal helpers
 * and absurdly large meshes (sky domes, ground planes > 1 km) so a skybox does
 * not push the camera into space.
 */
export function computeCameraPresets(scene: THREE.Object3D, overrides?: Partial<CameraPresetMap>): CameraPresetMap {
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  scene.updateMatrixWorld(true);
  scene.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || isInternal(o) || !visibleChain(o)) return;
    tmp.setFromObject(mesh);
    if (tmp.isEmpty()) return;
    const size = tmp.getSize(new THREE.Vector3());
    if (Math.max(size.x, size.y, size.z) > 1000) return;
    box.union(tmp);
  });
  if (box.isEmpty()) box.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5));
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const r = THREE.MathUtils.clamp(Math.max(size.x, size.z) / 2, 1, 500);
  const h = Math.max(size.y, 0.5);
  const low = box.min.y;
  const midY = low + Math.min(h * 0.35, 1.2 * Math.max(1, r / 5));
  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  const p = (x: number, y: number, z: number): Vec3 => [round3(x), round3(y), round3(z)];
  const presets: CameraPresetMap = {
    overview: { position: p(c.x + r * 0.95, low + h * 0.6 + r * 0.65, c.z + r * 1.05), target: p(c.x, midY, c.z) },
    bench: { position: p(c.x + r * 0.08, midY + r * 0.25, c.z + r * 0.62), target: p(c.x, midY, c.z) },
    top: { position: p(c.x, low + h + r * 2.1, c.z + 0.01), target: p(c.x, low, c.z) },
    front: { position: p(c.x, midY + r * 0.15, c.z + r * 1.9), target: p(c.x, midY, c.z) },
  };
  return { ...presets, ...overrides };
}

// ─── Generic lighting hooks (for apps that expose none) ──────────────────────

/** Scales every app light (and exposure) from a baseline captured on first use. 1 = unchanged. */
export function genericBrightness(scene: THREE.Scene, renderer: THREE.WebGLRenderer): (value: number) => void {
  let baseline: Map<THREE.Light, number> | null = null;
  let exposure = renderer.toneMappingExposure;
  return value => {
    if (!baseline) {
      baseline = new Map();
      exposure = renderer.toneMappingExposure;
      scene.traverse(o => {
        const light = o as THREE.Light;
        if (light.isLight && !o.userData[CUSTOM_LIGHT_ID] && !isInternal(o)) baseline!.set(light, light.intensity);
      });
    }
    const k = Math.max(0.15, Math.min(2, value));
    baseline.forEach((intensity, light) => (light.intensity = intensity * k));
    renderer.toneMappingExposure = exposure * (0.75 + k * 0.25);
  };
}

/** Toggles the shadow map; materials are flagged for recompilation so the change shows immediately. */
export function genericShadows(scene: THREE.Scene, renderer: THREE.WebGLRenderer): (on: boolean) => void {
  return on => {
    if (renderer.shadowMap.enabled === on) return;
    renderer.shadowMap.enabled = on;
    scene.traverse(o => {
      const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach(m => (m.needsUpdate = true));
    });
  };
}

// ─── Shared raycast filtering ────────────────────────────────────────────────

function visibleChain(object: THREE.Object3D): boolean {
  let o: THREE.Object3D | null = object;
  while (o) {
    if (!o.visible) return false;
    o = o.parent;
  }
  return true;
}

function underWaypoints(object: THREE.Object3D): boolean {
  let o: THREE.Object3D | null = object;
  while (o) {
    if (o.name === "waypoints") return true;
    o = o.parent;
  }
  return false;
}

function isDescendantOf(object: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  let o: THREE.Object3D | null = object;
  while (o) {
    if (o === ancestor) return true;
    o = o.parent;
  }
  return false;
}

function isSolidHit(hit: THREE.Intersection): boolean {
  const o = hit.object;
  if ((o as THREE.Line).isLine || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite) return false;
  return (o as THREE.Mesh).isMesh === true;
}

// ─── Runtime ─────────────────────────────────────────────────────────────────

export class StudioRuntime {
  readonly index: SceneIndex;
  readonly runner: PatchRunner;
  bridge: LabBridge | null = null;
  editor: EditorTools | null = null;
  readonly baseWaypoints: WaypointPatch[];
  readonly raycaster = new THREE.Raycaster();
  private helloTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  private assetBlobs = new Map<string, Blob>();
  private treeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly options: ResolvedStudioOptions,
    readonly flags: StudioUrlFlags,
  ) {
    const h = options.handles;
    h.setBrightness ??= genericBrightness(h.scene, h.renderer);
    h.setShadows ??= genericShadows(h.scene, h.renderer);
    this.index = new SceneIndex(options.handles.scene, options.handles.interactables);
    this.baseWaypoints = (options.getWaypoints?.() ?? []).map(waypointToPatch);
    this.runner = new PatchRunner({
      handles: options.handles,
      index: this.index,
      loadAssetBlob: id => this.loadAssetBlob(id),
      log: (level, message) => this.log(level, message),
      onSceneChanged: () => this.scheduleTree(),
      onCustomInteract: options.onCustomInteract ?? ((binding, ctx) => showDefaultInteraction(binding, ctx)),
      waypoints: options.setWaypoints
        ? { base: this.baseWaypoints, set: next => options.setWaypoints!(next.map(patchToWaypoint)) }
        : undefined,
    });
  }

  get handles() {
    return this.options.handles;
  }

  /** True when the host passed no interactables array: Forge Studio handles clicks on custom objects itself. */
  get managesClicks() {
    return this.managedClicks;
  }
  private managedClicks = false;
  private clickCleanup: (() => void) | null = null;

  start() {
    if (this.options.dracoDecoderPath) setDracoDecoderPath(this.options.dracoDecoderPath);
    if (this.options.managedInteractables) this.installManagedClicks();
    if (this.flags.studio) {
      document.documentElement.dataset.studio = "true";
      this.editor = new EditorTools(this);
      // Debug handle for devtools / automated QA (studio mode only).
      (window as unknown as { __forgeStudio?: StudioRuntime }).__forgeStudio = this;
      this.startHandshake();
    } else if (this.flags.patchId) {
      void this.loadStandalonePatch(this.flags.patchId);
    }
  }

  /**
   * Generic three.js apps have no click → interactable plumbing. Raycast pointer
   * taps on the canvas against the custom interactables the patch registered.
   */
  private installManagedClicks() {
    this.managedClicks = true;
    const canvas = this.handles.renderer.domElement;
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => void (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      down = null;
      if (this.editor?.mode === "edit") return;
      const list = this.handles.interactables;
      if (!list.length) return;
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.handles.camera);
      const hits = this.raycaster.intersectObjects(list.map(i => i.mesh), true);
      for (const hit of hits) {
        const item = list.find(i => isDescendantOf(hit.object, i.mesh));
        if (item?.onClick) {
          item.onClick();
          return;
        }
      }
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    this.clickCleanup = () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
    };
  }

  get patchBaseUrl() {
    return (this.options.patchBaseUrl ?? "/studio-patches").replace(/\/+$/, "");
  }

  dispose() {
    this.disposed = true;
    this.clickCleanup?.();
    if (this.helloTimer) clearInterval(this.helloTimer);
    if (this.treeTimer) clearTimeout(this.treeTimer);
    window.removeEventListener("message", this.onWindowMessage);
    this.editor?.dispose();
    this.editor = null;
    this.bridge?.close();
    this.bridge = null;
    this.runner.dispose();
    delete document.documentElement.dataset.studio;
    const w = window as unknown as { __forgeStudio?: StudioRuntime };
    if (w.__forgeStudio === this) delete w.__forgeStudio;
  }

  log(level: "info" | "warn" | "error", message: string) {
    if (this.bridge) this.bridge.send("RUNTIME_LOG", { level, message });
    else (level === "error" ? console.error : level === "warn" ? console.warn : console.info)(`[Forge Studio] ${message}`);
  }

  // ─── Assets ────────────────────────────────────────────────────────────────

  async loadAssetBlob(assetId: string): Promise<Blob | null> {
    const cached = this.assetBlobs.get(assetId);
    if (cached) return cached;
    let blob: Blob | null = null;
    if (this.bridge) {
      const res = await this.bridge.request("GET_ASSET", { assetId }, { timeoutMs: 120_000 }).catch(() => null);
      if (res) blob = new Blob([res.buffer], { type: res.record.mimeType });
    }
    if (!blob) blob = (await getAsset(assetId).catch(() => null))?.blob ?? null;
    if (!blob) {
      const record = this.runner.current?.assets.find(a => a.id === assetId);
      const urls = [record?.url, this.flags.patchId && record ? `${this.patchBaseUrl}/${this.flags.patchId}/assets/${assetId}.${record.format}` : undefined];
      for (const url of urls) {
        if (!url) continue;
        const res = await fetch(url).catch(() => null);
        if (res?.ok) {
          blob = await res.blob();
          break;
        }
      }
    }
    if (blob) this.assetBlobs.set(assetId, blob);
    return blob;
  }

  // ─── Standalone ?patch=<id> ────────────────────────────────────────────────

  private async loadStandalonePatch(patchId: string) {
    let manifest: ScenePatchManifest | null = await getPatch(patchId).catch(() => null);
    if (!manifest) {
      const res = await fetch(`${this.patchBaseUrl}/${encodeURIComponent(patchId)}/manifest.json`).catch(() => null);
      if (res?.ok) {
        const validated = validateManifest(await res.json().catch(() => null));
        if (validated.ok) manifest = validated.manifest;
      }
    }
    if (this.disposed) return;
    if (!manifest) {
      console.warn(`[Forge Studio] patch "${patchId}" not found in IndexedDB or ${this.patchBaseUrl}/`);
      return;
    }
    await this.runner.apply(manifest);
    console.info(`[Forge Studio] applied patch "${manifest.name}" (${manifest.id})`);
  }

  // ─── Handshake ─────────────────────────────────────────────────────────────

  private startHandshake() {
    if (window.parent === window) {
      console.info("[Forge Studio] ?studio=1 set but the page is not framed — open it from Forge Studio.");
      return;
    }
    window.addEventListener("message", this.onWindowMessage);
    let attempts = 0;
    const hello = () => {
      if (this.bridge || this.disposed || attempts++ > 60) {
        if (this.helloTimer) clearInterval(this.helloTimer);
        return;
      }
      window.parent.postMessage({ channel: STUDIO_CHANNEL, id: nextMessageId("hello"), type: HANDSHAKE_HELLO, payload: { labId: this.options.labId } }, "*");
    };
    hello();
    this.helloTimer = setInterval(hello, 500);
  }

  private onWindowMessage = (event: MessageEvent) => {
    if (event.source !== window.parent) return;
    if (!isBridgeEnvelope(event.data) || event.data.type !== HANDSHAKE_CONNECT) return;
    const allowed = new Set([window.location.origin, ...DEFAULT_STUDIO_ORIGINS, ...(this.options.allowedOrigins ?? [])]);
    if (!allowed.has(event.origin)) {
      console.warn(`[Forge Studio] rejected bridge from untrusted origin ${event.origin}`);
      return;
    }
    const port = event.ports[0];
    if (!port) return;
    this.bridge?.close();
    if (this.helloTimer) clearInterval(this.helloTimer);
    this.bridge = new BridgeEndpoint(createPortTransport(port));
    this.wire(this.bridge);
    this.bridge.send("STUDIO_READY", this.readyPayload());
    console.info(`[Forge Studio] LabBridge ready (${this.options.labId}, three r${THREE.REVISION})`);
  };

  private wire(bridge: LabBridge) {
    const editor = this.editor!;
    bridge.on("SET_EDITOR_MODE", ({ mode }) => editor.setMode(mode));
    bridge.on("SET_TRANSFORM_MODE", p => editor.setTransformMode(p.mode, p.space, p.snapGrid, p.surfaceSnap));
    bridge.on("SELECT_NODE", ({ nodeKey }) => editor.select(nodeKey));
    bridge.on("FOCUS_CAMERA", p => editor.focus(p));
    bridge.on("APPLY_PATCH", async ({ manifest, assetBlobs }) => {
      if (assetBlobs) Object.entries(assetBlobs).forEach(([id, buf]) => this.assetBlobs.set(id, new Blob([buf])));
      await this.runner.apply(manifest);
      this.index.refresh();
      editor.afterPatch();
      this.scheduleTree();
    });
    bridge.on("ADD_CUSTOM_NODE", async ({ node, asset, binary }) => {
      if (binary) this.assetBlobs.set(asset.id, new Blob([binary], { type: asset.mimeType }));
      await this.mutate(m => {
        m.customNodes = [...m.customNodes.filter(n => n.id !== node.id), node];
        if (!m.assets.some(a => a.id === asset.id)) m.assets = [...m.assets, asset];
      });
    });
    bridge.on("REMOVE_CUSTOM_NODE", ({ nodeId }) => this.mutate(m => void (m.customNodes = m.customNodes.filter(n => n.id !== nodeId))));
    bridge.on("UPDATE_NODE_TRANSFORM", ({ nodeKey, transform }) =>
      this.mutate(m => {
        const custom = nodeKey.startsWith("custom:") ? m.customNodes.find(n => `custom:${n.id}` === nodeKey) : null;
        if (custom) custom.transform = transform;
        else m.nodeOverrides[nodeKey] = { ...(m.nodeOverrides[nodeKey] ?? { targetKey: nodeKey }), transform };
      }),
    );
    bridge.on("UPDATE_NODE_VISIBILITY", ({ nodeKey, visible }) =>
      this.mutate(m => {
        const custom = m.customNodes.find(n => `custom:${n.id}` === nodeKey);
        if (custom) custom.visible = visible;
        else m.nodeOverrides[nodeKey] = { ...(m.nodeOverrides[nodeKey] ?? { targetKey: nodeKey }), visible };
      }),
    );
    bridge.on("UPDATE_NODE_MATERIAL", ({ nodeKey, material, textures }) => {
      if (textures) Object.entries(textures).forEach(([id, buf]) => this.assetBlobs.set(id, new Blob([buf])));
      return this.mutate(m => {
        const custom = m.customNodes.find(n => `custom:${n.id}` === nodeKey);
        if (custom) custom.materialOverride = material;
        else m.nodeOverrides[nodeKey] = { ...(m.nodeOverrides[nodeKey] ?? { targetKey: nodeKey }), materialOverride: material };
      });
    });
    bridge.on("UPDATE_ENVIRONMENT", ({ env, hdriBuffer }) => {
      if (hdriBuffer && env?.hdriAssetId) this.assetBlobs.set(env.hdriAssetId, new Blob([hdriBuffer]));
      return this.mutate(m => void (m.environment = env ?? undefined));
    });
    bridge.on("UPDATE_LIGHTING", ({ lighting }) => this.mutate(m => void (m.lighting = lighting ?? undefined)));
    bridge.on("UPDATE_WAYPOINTS", ({ waypoints }) => this.mutate(m => void (m.waypoints = waypoints)));

    bridge.handle("RAYCAST_SURFACE", ({ ndc }) => ({ point: editor.surfacePointAt(new THREE.Vector2(ndc[0], ndc[1])) }));
    bridge.handle("GET_CAMERA", () => editor.cameraInfo());
    bridge.handle("SNAP_TO_SURFACE", ({ nodeKey }) => ({ transform: editor.snapNodeToSurface(nodeKey) }));
    bridge.handle("EXPORT_GLB", async ({ onlyVisible }) => {
      const buffer = await editor.exportGlb(onlyVisible ?? true);
      return withTransfer({ buffer }, [buffer]);
    });
  }

  /** Apply a granular edit to the current manifest (for direct protocol callers). */
  async mutate(fn: (m: ScenePatchManifest) => void) {
    const base = this.runner.current ?? createEmptyManifest(window.location.pathname);
    const next = JSON.parse(JSON.stringify(base)) as ScenePatchManifest;
    fn(next);
    await this.runner.apply(next);
    this.index.refresh();
    this.editor?.afterPatch();
    this.scheduleTree();
  }

  scheduleTree() {
    if (!this.bridge) return;
    if (this.treeTimer) clearTimeout(this.treeTimer);
    this.treeTimer = setTimeout(() => {
      this.index.refresh();
      this.bridge?.send("SCENE_TREE_UPDATED", { nodes: this.index.tree() });
    }, 60);
  }

  // ─── Introspection ─────────────────────────────────────────────────────────

  capabilities(): LabCapabilities {
    const has = (name: string) => !!this.handles.scene.getObjectByName(name);
    const roomSurfaces: LabCapabilities["roomSurfaces"] = ["floor"];
    if (has("room-wall-north")) roomSurfaces.push("walls");
    if (has("room-ceiling")) roomSurfaces.push("ceiling");
    if (has("lab-bench-top")) roomSurfaces.push("benchTop");
    if (has("lab-bench-leg") || has("lab-bench-cabinet")) roomSurfaces.push("benchEdge");
    return {
      editor: true,
      waypoints: !!this.options.setWaypoints,
      customInteract: !!this.options.onCustomInteract,
      brightness: !!this.handles.setBrightness,
      shadows: !!this.handles.setShadows,
      roomSurfaces,
      accentStripes: has("accent-stripe-north") || has("accent-stripe-west"),
    };
  }

  baseLights(): BaseLightInfo[] {
    const out: BaseLightInfo[] = [];
    this.index.byKey.forEach((object, key) => {
      const light = object as THREE.Light;
      if (!light.isLight || object.userData[CUSTOM_ID]) return;
      const type = lightTypeOf(light);
      if (!type) return;
      const hemi = light as THREE.HemisphereLight;
      out.push({
        key,
        name: object.name || labelFor(object),
        type,
        color: `#${light.color.getHexString()}`,
        groundColor: hemi.isHemisphereLight ? `#${hemi.groundColor.getHexString()}` : undefined,
        intensity: light.intensity,
        position: type === "ambient" ? undefined : v3(light.position),
        castShadow: light.castShadow,
      });
    });
    return out;
  }

  stats(fps = 0): PerformanceStats {
    const info = this.handles.renderer.info;
    return {
      fps: Math.round(fps),
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
    };
  }

  readyPayload(): StudioReadyPayload {
    return {
      labId: this.options.labId,
      threeVersion: THREE.REVISION,
      capabilities: this.capabilities(),
      initialTree: this.index.tree(),
      baseWaypoints: this.baseWaypoints,
      baseLights: this.baseLights(),
      baseEnvironment: this.runner.environment.baseEnvironment(),
      stats: this.stats(),
    };
  }
}

// ─── Editor tools (studio mode only) ─────────────────────────────────────────

class EditorTools {
  mode: EditorMode = "playtest";
  readonly camera: THREE.PerspectiveCamera;
  private overlay: HTMLDivElement;
  private style: HTMLStyleElement;
  private orbit: OrbitControls;
  private gizmo: TransformControls;
  private gizmoHelper: THREE.Object3D;
  private selectionBox: THREE.BoxHelper;
  private hoverBox: THREE.BoxHelper;
  private selectedKey: string | null = null;
  private selected: THREE.Object3D | null = null;
  private dragBefore: TransformData | null = null;
  private surfaceSnap = false;
  private gizmoMode: GizmoMode = "translate";
  private raf = 0;
  private resizeObserver: ResizeObserver | null = null;
  private originalRender: THREE.WebGLRenderer["render"];
  private downAt: { x: number; y: number; button: number } | null = null;
  private hoverNdc: THREE.Vector2 | null = null;
  private frames = 0;
  private lastStats = performance.now();
  private cameraTween: { from: THREE.Vector3; to: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; start: number; dur: number } | null = null;
  private lastRect = "";
  private presets: CameraPresetMap;

  constructor(private rt: StudioRuntime) {
    const { scene, renderer } = rt.handles;
    const canvas = renderer.domElement;
    this.presets = computeCameraPresets(scene, rt.options.cameraPresets);
    const span = Math.hypot(...this.presets.overview.position.map((v, i) => v - this.presets.overview.target[i]));

    this.camera = new THREE.PerspectiveCamera(50, Math.max(1, canvas.clientWidth) / Math.max(1, canvas.clientHeight), Math.max(0.01, span / 400), Math.max(300, span * 30));
    this.camera.position.set(...this.presets.overview.position);

    this.style = document.createElement("style");
    this.style.dataset.studio = "edit-css";
    this.style.textContent = editCss(rt.options.hudSelectors);
    document.head.appendChild(this.style);

    this.overlay = document.createElement("div");
    this.overlay.dataset.studioOverlay = "true";
    this.overlay.tabIndex = -1;
    Object.assign(this.overlay.style, { position: "fixed", left: "0", top: "0", width: "0", height: "0", zIndex: "2147483000", display: "none", touchAction: "none", outline: "none", cursor: "default" });
    document.body.appendChild(this.overlay);

    this.orbit = new OrbitControls(this.camera, this.overlay);
    this.orbit.target.set(...this.presets.overview.target);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.12;
    this.orbit.screenSpacePanning = true;
    this.orbit.maxDistance = Math.max(80, span * 6);
    this.orbit.enabled = false;
    this.orbit.update();

    this.gizmo = new TransformControls(this.camera, this.overlay);
    this.gizmo.setSize(0.9);
    this.gizmo.enabled = false;
    this.gizmoHelper = markInternal(this.gizmo.getHelper());
    this.gizmoHelper.traverse(o => (o.userData[INTERNAL] = true));
    scene.add(this.gizmoHelper);
    this.gizmo.addEventListener("dragging-changed", e => {
      this.orbit.enabled = this.mode === "edit" && !(e as unknown as { value: boolean }).value;
    });
    this.gizmo.addEventListener("mouseDown", () => {
      if (this.selected) this.dragBefore = readTransform(this.selected);
    });
    this.gizmo.addEventListener("objectChange", () => this.onGizmoChange());
    this.gizmo.addEventListener("mouseUp", () => this.commitDrag());

    this.selectionBox = markInternal(new THREE.BoxHelper(new THREE.Object3D(), 0x22d3ee));
    (this.selectionBox.material as THREE.LineBasicMaterial).depthTest = false;
    this.selectionBox.renderOrder = 999;
    this.selectionBox.visible = false;
    this.hoverBox = markInternal(new THREE.BoxHelper(new THREE.Object3D(), 0xffffff));
    Object.assign(this.hoverBox.material as THREE.LineBasicMaterial, { transparent: true, opacity: 0.35, depthTest: false });
    this.hoverBox.visible = false;
    scene.add(this.selectionBox, this.hoverBox);

    // Swap the camera at render time; the lab keeps rendering handles.camera as usual.
    this.originalRender = renderer.render;
    const original = this.originalRender;
    renderer.render = (s: THREE.Object3D, c: THREE.Camera) => original.call(renderer, s, this.mode === "edit" && s === scene ? this.camera : c);

    this.overlay.addEventListener("pointerdown", this.onPointerDown);
    this.overlay.addEventListener("pointerup", this.onPointerUp);
    this.overlay.addEventListener("pointermove", this.onPointerMove);
    this.overlay.addEventListener("pointerleave", this.onPointerLeave);
    this.overlay.addEventListener("dblclick", this.onDoubleClick);
    this.overlay.addEventListener("contextmenu", e => e.preventDefault());
    window.addEventListener("keydown", this.onKeyDown, true);
    document.addEventListener("dragover", this.onDragOver);
    document.addEventListener("drop", this.onDrop);

    const container = canvas.parentElement;
    if (container && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.onResize());
      this.resizeObserver.observe(container);
    }
    this.loop();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    const { scene, renderer } = this.rt.handles;
    renderer.render = this.originalRender;
    this.resizeObserver?.disconnect();
    window.removeEventListener("keydown", this.onKeyDown, true);
    document.removeEventListener("dragover", this.onDragOver);
    document.removeEventListener("drop", this.onDrop);
    this.gizmo.detach();
    this.gizmo.dispose();
    this.orbit.dispose();
    scene.remove(this.gizmoHelper, this.selectionBox, this.hoverBox);
    this.selectionBox.geometry.dispose();
    (this.selectionBox.material as THREE.Material).dispose();
    this.hoverBox.geometry.dispose();
    (this.hoverBox.material as THREE.Material).dispose();
    this.overlay.remove();
    this.style.remove();
    delete document.documentElement.dataset.studioEdit;
  }

  // ─── Mode switching ────────────────────────────────────────────────────────

  setMode(mode: EditorMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    const edit = mode === "edit";
    if (edit) {
      document.documentElement.dataset.studioEdit = "true";
      this.rt.options.controls?.cancelWalk?.();
      this.rt.runner.resetPlaytestState();
    } else {
      delete document.documentElement.dataset.studioEdit;
      this.hoverBox.visible = false;
    }
    this.overlay.style.display = edit ? "block" : "none";
    this.orbit.enabled = edit;
    this.gizmo.enabled = edit;
    this.gizmoHelper.visible = edit && !!this.gizmo.object;
    this.selectionBox.visible = edit && !!this.selected;
    this.rt.runner.setHelpersVisible(edit);
    this.onResize();
    if (edit) this.overlay.focus({ preventScroll: true });
  }

  setTransformMode(mode: GizmoMode, space: GizmoSpace, snapGrid: number | null, surfaceSnap: boolean) {
    this.gizmoMode = mode;
    this.gizmo.setMode(mode);
    this.gizmo.setSpace(space);
    this.gizmo.setTranslationSnap(snapGrid);
    this.gizmo.setRotationSnap(snapGrid ? THREE.MathUtils.degToRad(15) : null);
    this.gizmo.setScaleSnap(snapGrid ? 0.05 : null);
    this.surfaceSnap = surfaceSnap;
    this.applyGizmoConstraints();
  }

  // ─── Selection ─────────────────────────────────────────────────────────────

  private resolve(key: string): THREE.Object3D | null {
    if (key.startsWith("waypoint:")) {
      const id = key.slice("waypoint:".length);
      const group = this.rt.handles.scene.getObjectByName("waypoints");
      return group?.children.find(c => (c.userData.wp as { id?: string } | undefined)?.id === id) ?? null;
    }
    if (key.startsWith("light:")) return this.rt.runner.customLightObject(key.slice("light:".length));
    return this.rt.index.get(key) ?? null;
  }

  select(key: string | null) {
    this.selectedKey = key;
    this.selected = key ? this.resolve(key) : null;
    if (key && !this.selected) this.selectedKey = null;
    this.attachGizmo();
    this.emitSelection();
  }

  private attachGizmo() {
    const obj = this.selected;
    const locked = !!(this.selectedKey && this.rt.runner.isLocked(this.selectedKey));
    if (obj && !locked) this.gizmo.attach(obj);
    else this.gizmo.detach();
    this.gizmoHelper.visible = this.mode === "edit" && !!this.gizmo.object;
    this.selectionBox.visible = this.mode === "edit" && !!obj;
    if (obj) this.selectionBox.setFromObject(obj);
    this.applyGizmoConstraints();
  }

  private applyGizmoConstraints() {
    const key = this.selectedKey ?? "";
    const isWaypoint = key.startsWith("waypoint:");
    const isLight = key.startsWith("light:") || !!(this.selected as THREE.Light | null)?.isLight;
    if (isWaypoint || isLight) this.gizmo.setMode("translate");
    else this.gizmo.setMode(this.gizmoMode);
    this.gizmo.showY = !isWaypoint;
  }

  /** Re-resolve the selection after a patch apply (objects may have been rebuilt). */
  afterPatch() {
    if (this.gizmo.dragging) return;
    if (this.selectedKey) {
      const obj = this.resolve(this.selectedKey);
      if (obj !== this.selected) {
        this.selected = obj;
        if (!obj) this.selectedKey = null;
      }
      this.attachGizmo();
      this.emitSelection();
    }
  }

  private emitSelection() {
    const bridge = this.rt.bridge;
    if (!bridge) return;
    const obj = this.selected;
    const key = this.selectedKey;
    if (!obj || !key) {
      bridge.send("SELECTION_CHANGED", { nodeKey: null });
      return;
    }
    const box = new THREE.Box3().setFromObject(obj);
    let firstMat: THREE.Material | undefined;
    let meshCount = 0;
    obj.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || isInternal(mesh)) return;
      meshCount++;
      if (!firstMat) firstMat = Array.isArray(mesh.material) ? mesh.material[0] : (mesh.material as THREE.Material);
    });
    const info: SelectionInfo = {
      nodeKey: key,
      label: key.startsWith("waypoint:") ? `Waypoint · ${(obj.userData.wp as { label?: string })?.label ?? key}` : labelFor(obj),
      kind: key.startsWith("waypoint:") ? "waypoint" : key.startsWith("light:") ? "light-gizmo" : obj.userData[CUSTOM_ID] ? "custom" : (obj as THREE.Light).isLight ? "light" : "object",
      transform: readTransform(obj),
      bounds: box.isEmpty() ? undefined : { size: v3(box.getSize(new THREE.Vector3())), center: v3(box.getCenter(new THREE.Vector3())) },
      material: { ...summarizeMaterial(firstMat), meshCount },
    };
    bridge.send("SELECTION_CHANGED", info);
  }

  private onGizmoChange() {
    const obj = this.selected;
    if (!obj) return;
    if (this.surfaceSnap && this.gizmoMode === "translate" && this.gizmo.axis && !this.gizmo.axis.includes("Y")) this.snapObjectToSurface(obj);
    if (this.selectedKey?.startsWith("waypoint:")) obj.position.y = 0;
    this.selectionBox.setFromObject(obj);
  }

  private commitDrag() {
    const obj = this.selected;
    const key = this.selectedKey;
    const before = this.dragBefore;
    this.dragBefore = null;
    if (!obj || !key || !before) return;
    const after = readTransform(obj);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    this.rt.bridge?.send("TRANSFORM_COMMITTED", { nodeKey: key, before, after });
  }

  // ─── Picking ───────────────────────────────────────────────────────────────

  private ndcFromEvent(e: { clientX: number; clientY: number }): THREE.Vector2 {
    const rect = this.rt.handles.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  }

  private activeCamera(): THREE.Camera {
    return this.mode === "edit" ? this.camera : this.rt.handles.camera;
  }

  private pick(ndc: THREE.Vector2, parentSelect: boolean): string | null {
    const { scene } = this.rt.handles;
    this.rt.raycaster.setFromCamera(ndc, this.activeCamera());
    const hits = this.rt.raycaster.intersectObjects(scene.children, true);
    for (const hit of hits) {
      const o = hit.object;
      if (!visibleChain(o) && !o.userData[PICK_KEY]) continue;
      if (o.userData[PICK_KEY]) return o.userData[PICK_KEY] as string;
      if (isInternal(o) || !isSolidHit(hit)) continue;
      // Waypoint marker → waypoint key
      let w: THREE.Object3D | null = o;
      while (w && !w.userData.wp) w = w.parent;
      if (w) return `waypoint:${(w.userData.wp as { id: string }).id}`;
      if (underWaypoints(o)) continue;
      // Custom apparatus are atomic
      let c: THREE.Object3D | null = o;
      while (c && !c.userData[CUSTOM_ID]) c = c.parent;
      if (c) return c.userData[KEY] as string;
      let target: THREE.Object3D | null = o;
      if (parentSelect && o.parent && o.parent !== scene) target = o.parent;
      while (target && !target.userData[KEY]) target = target.parent;
      if (!target || target === scene) {
        this.rt.index.refresh();
        target = o;
      }
      const key = target.userData[KEY] as string | undefined;
      if (key) return key;
    }
    return null;
  }

  private onPointerDown = (e: PointerEvent) => {
    this.downAt = { x: e.clientX, y: e.clientY, button: e.button };
  };

  private onPointerUp = (e: PointerEvent) => {
    const down = this.downAt;
    this.downAt = null;
    if (!down || down.button !== 0 || e.button !== 0) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    if (this.gizmo.dragging || this.gizmo.axis !== null) return;
    const key = this.pick(this.ndcFromEvent(e), e.shiftKey);
    this.select(key);
  };

  private onPointerMove = (e: PointerEvent) => {
    this.hoverNdc = this.downAt ? null : this.ndcFromEvent(e);
  };

  private onPointerLeave = () => {
    this.hoverNdc = null;
    this.hoverBox.visible = false;
  };

  private onDoubleClick = () => {
    if (this.selectedKey) this.focus({ nodeKey: this.selectedKey });
  };

  // ─── Surfaces ──────────────────────────────────────────────────────────────

  private solidSurfaceHits(exclude?: THREE.Object3D): THREE.Intersection[] {
    return this.rt.raycaster
      .intersectObjects(this.rt.handles.scene.children, true)
      .filter(h => isSolidHit(h) && !isInternal(h.object) && visibleChain(h.object) && !underWaypoints(h.object) && !(exclude && isDescendantOf(h.object, exclude)));
  }

  /** World point on the first upward-facing surface under the given screen point. */
  surfacePointAt(ndc: THREE.Vector2): Vec3 | null {
    this.rt.raycaster.setFromCamera(ndc, this.activeCamera());
    const hits = this.solidSurfaceHits();
    const up = hits.find(h => {
      if (!h.face) return false;
      const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
      return n.y > 0.5;
    });
    if (up) return v3(up.point);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const p = this.rt.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return p ? v3(p) : null;
  }

  /** Drop `object` straight down so its lowest point rests on the surface below it. */
  snapObjectToSurface(object: THREE.Object3D): boolean {
    object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object);
    if (box.isEmpty()) return false;
    const origin = new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.01, (box.min.z + box.max.z) / 2);
    this.rt.raycaster.set(origin, new THREE.Vector3(0, -1, 0));
    this.rt.raycaster.far = 100;
    const hits = this.solidSurfaceHits(object);
    this.rt.raycaster.far = Infinity;
    const hit = hits.find(h => {
      if (!h.face) return true;
      return h.face.normal.clone().transformDirection(h.object.matrixWorld).y > 0.3;
    });
    const surfaceY = hit ? hit.point.y : 0;
    const dy = surfaceY - box.min.y;
    if (Math.abs(dy) < 1e-5) return true;
    const world = object.getWorldPosition(new THREE.Vector3());
    world.y += dy;
    if (object.parent) object.parent.worldToLocal(world);
    object.position.copy(world);
    object.updateMatrixWorld(true);
    return true;
  }

  snapNodeToSurface(key: string): TransformData | null {
    const obj = this.resolve(key);
    if (!obj) return null;
    const before = readTransform(obj);
    this.snapObjectToSurface(obj);
    const after = readTransform(obj);
    writeTransform(obj, before); // the Studio persists via APPLY_PATCH (undoable)
    return after;
  }

  // ─── Camera ────────────────────────────────────────────────────────────────

  focus(p: { nodeKey?: string; waypointId?: string; preset?: CameraPreset }) {
    let target: THREE.Vector3;
    let position: THREE.Vector3;
    if (p.preset) {
      if (p.preset === "overview") this.presets = computeCameraPresets(this.rt.handles.scene, this.rt.options.cameraPresets);
      target = new THREE.Vector3(...this.presets[p.preset].target);
      position = new THREE.Vector3(...this.presets[p.preset].position);
    } else if (p.waypointId) {
      // Preview what the student sees after Quick Travel: eye height at the waypoint, facing lookAt.
      const wp = this.rt.options.getWaypoints?.().find(w => w.id === p.waypointId);
      if (!wp) return;
      position = new THREE.Vector3(wp.position.x, this.rt.options.eyeHeight ?? 1.7, wp.position.z);
      target = wp.lookAt ? wp.lookAt.clone() : position.clone().add(new THREE.Vector3(0, -0.15, -1));
      if (target.distanceTo(position) < 0.05) target.z -= 1;
    } else {
      const obj = p.nodeKey ? this.resolve(p.nodeKey) : null;
      if (!obj) return;
      const box = new THREE.Box3().setFromObject(obj);
      const sphere = box.isEmpty() ? new THREE.Sphere(obj.getWorldPosition(new THREE.Vector3()), 0.5) : box.getBoundingSphere(new THREE.Sphere());
      target = sphere.center.clone();
      const radius = Math.max(0.15, sphere.radius);
      const dist = radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.15;
      const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
      if (dir.lengthSq() < 1e-6) dir.set(0.5, 0.5, 1).normalize();
      position = target.clone().add(dir.multiplyScalar(dist));
    }
    if (this.mode !== "edit") {
      this.camera.position.copy(position);
      this.orbit.target.copy(target);
      this.orbit.update();
      return;
    }
    this.cameraTween = { from: this.camera.position.clone(), to: position, fromT: this.orbit.target.clone(), toT: target, start: performance.now(), dur: 450 };
  }

  cameraInfo(): { position: Vec3; target: Vec3; mode: EditorMode } {
    if (this.mode === "edit") return { position: v3(this.camera.position), target: v3(this.orbit.target), mode: this.mode };
    const yaw = this.rt.options.controls?.getYawObject();
    const cam = this.rt.handles.camera;
    const pos = yaw ? yaw.position.clone() : cam.getWorldPosition(new THREE.Vector3());
    const dir = cam.getWorldDirection(new THREE.Vector3());
    return { position: v3(pos), target: v3(pos.clone().add(dir.multiplyScalar(2))), mode: this.mode };
  }

  private onResize() {
    const { renderer, camera } = this.rt.handles;
    const container = renderer.domElement.parentElement;
    if (!container) return;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    const size = renderer.getSize(new THREE.Vector2());
    if (Math.round(size.x) !== w || Math.round(size.y) !== h) renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ─── Keyboard / drag-and-drop ──────────────────────────────────────────────

  private onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    const forward = () =>
      this.rt.bridge?.send("KEY_SHORTCUT", { key: e.key, code: e.code, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey });
    if (this.mode === "edit") {
      // The lab never sees keystrokes while editing.
      e.stopImmediatePropagation();
      const shortcut = ["w", "e", "r", "x", "f", "g", "p", "delete", "backspace", "escape"].includes(key) || (mod && ["z", "y", "d", "s"].includes(key));
      if (shortcut) {
        e.preventDefault();
        forward();
      }
    } else if (key === "p" && !mod && !e.altKey) {
      forward();
    } else if (mod && key === "s") {
      e.preventDefault(); // Save the patch instead of the page
      forward();
    }
  };

  private onDragOver = (e: DragEvent) => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (!types.includes("Files") && !types.includes("application/x-forge-studio-asset")) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  };

  private onDrop = (e: DragEvent) => {
    const dt = e.dataTransfer;
    if (!dt) return;
    const assetId = dt.getData("application/x-forge-studio-asset");
    const files = Array.from(dt.files ?? []);
    if (!assetId && !files.length) return;
    e.preventDefault();
    const hit = this.surfacePointAt(this.ndcFromEvent(e));
    if (assetId) this.rt.bridge?.send("ASSET_DROPPED", { assetId, hit });
    else this.rt.bridge?.send("FILES_DROPPED", { files, hit });
  };

  // ─── Export ────────────────────────────────────────────────────────────────

  async exportGlb(onlyVisible: boolean): Promise<ArrayBuffer> {
    const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
    const { scene } = this.rt.handles;
    const hidden: THREE.Object3D[] = [];
    scene.traverse(o => {
      if ((o.userData[INTERNAL] || o.name === "waypoints") && o.visible) {
        hidden.push(o);
        o.visible = false;
      }
    });
    try {
      const result = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible });
      return result as ArrayBuffer;
    } finally {
      hidden.forEach(o => (o.visible = true));
    }
  }

  // ─── Frame loop ────────────────────────────────────────────────────────────

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    this.frames++;
    if (now - this.lastStats >= 1000) {
      const fps = (this.frames * 1000) / (now - this.lastStats);
      this.frames = 0;
      this.lastStats = now;
      this.rt.bridge?.send("PERFORMANCE_STATS", this.rt.stats(fps));
    }
    if (this.mode !== "edit") return;

    // Keep the overlay glued to the canvas.
    const rect = this.rt.handles.renderer.domElement.getBoundingClientRect();
    const sig = `${rect.left}|${rect.top}|${rect.width}|${rect.height}`;
    if (sig !== this.lastRect) {
      this.lastRect = sig;
      Object.assign(this.overlay.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    }

    if (this.cameraTween) {
      const k = Math.min(1, (now - this.cameraTween.start) / this.cameraTween.dur);
      const ease = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(this.cameraTween.from, this.cameraTween.to, ease);
      this.orbit.target.lerpVectors(this.cameraTween.fromT, this.cameraTween.toT, ease);
      if (k >= 1) this.cameraTween = null;
    }
    this.orbit.update();

    if (this.selected) {
      if (!this.selected.parent) this.select(null);
      else this.selectionBox.setFromObject(this.selected);
    }

    if (this.hoverNdc && !this.gizmo.dragging) {
      const key = this.gizmo.axis ? null : this.pick(this.hoverNdc, false);
      const obj = key && key !== this.selectedKey ? this.resolve(key) : null;
      this.hoverBox.visible = !!obj;
      if (obj) this.hoverBox.setFromObject(obj);
      this.overlay.style.cursor = this.gizmo.axis ? "move" : obj ? "pointer" : "default";
      this.hoverNdc = null;
    }
    this.rt.runner.updateHelpers();
  };
}

export function startStudioRuntime(options: ResolvedStudioOptions, flags: StudioUrlFlags): () => void {
  const runtime = new StudioRuntime(options, flags);
  runtime.start();
  return () => runtime.dispose();
}
