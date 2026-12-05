
/**
 * Idempotent ScenePatchManifest reconciler (spec §5, §10 Phase 5). Runs both
 * inside the Studio iframe and standalone when a lab is opened with
 * `?patch=<id>`. Every change it makes is reversible: base transforms,
 * visibility and materials are backed up before the first override and
 * restored (with clones disposed) when the override disappears.
 */

import * as THREE from "three";
import type { RegisterStudioBridgeOptions, ResolvedSceneHandles, StudioInteractableLike } from "./bridge.js";
import { EnvironmentEngine } from "./environment-engine.js";
import { mergeSurfaceOverrides } from "./environment-presets.js";
import { applyMaterialOverride, cloneMaterialValue, disposeMaterialValue, disposeObjectDeep, releaseResolvedTextures, TextureLibrary } from "./materials.js";
import { normalizeModel, parseModel } from "./model-loader.js";
import { CUSTOM_ID, INTERNAL, KEY, LABEL, type SceneIndex } from "./scene-index.js";
import { STARTER_ASSETS } from "./starter-apparatus.js";
import { mergeWaypoints } from "./manifest.js";
import type { AssetRecord, CustomApparatusNode, ExistingNodeOverride, InteractableBinding, ScenePatchManifest, TransformData, WaypointPatch } from "./types.js";

export interface PatchRunnerHost {
  handles: ResolvedSceneHandles;
  index: SceneIndex;
  /** Resolve an asset's bytes (IndexedDB, Studio GET_ASSET, or URL). */
  loadAssetBlob: (assetId: string) => Promise<Blob | null>;
  log: (level: "info" | "warn" | "error", message: string) => void;
  /** Called after nodes are added/removed so the outliner can refresh. */
  onSceneChanged: () => void;
  /** Lab hook that runs a custom apparatus' bound action (inspect / chemical / hazard / station / quiz). */
  onCustomInteract?: RegisterStudioBridgeOptions["onCustomInteract"];
  /** Quick-travel waypoints: the lab's originals and a setter (absent when the lab has no waypoint hook). */
  waypoints?: { base: WaypointPatch[]; set: (next: WaypointPatch[]) => void };
}

interface CustomState {
  node: CustomApparatusNode;
  root: THREE.Group;
  assetId: string;
  /** Materials as cloned at load time (one per mesh) — the base for overrides. */
  baseMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  materialJson: string;
  placeholder: boolean;
  /** Live entry in handles.interactables while the binding is enabled. */
  interactable?: StudioInteractableLike;
  /** Raycast-only stand-in used when hover glow is off (it has no emissive material). */
  hitProxy?: THREE.Mesh;
  bindingJson: string;
  /** Hazard resolved during playtest (animated out and hidden until reset). */
  resolved: boolean;
}

interface OverrideState {
  object: THREE.Object3D;
  json: string;
  backup: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3; visible: boolean };
  materials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
}

export function readTransform(object: THREE.Object3D): TransformData {
  const r = (n: number) => Math.round(n * 100000) / 100000;
  return {
    position: [r(object.position.x), r(object.position.y), r(object.position.z)],
    rotation: [r(object.rotation.x), r(object.rotation.y), r(object.rotation.z)],
    scale: [r(object.scale.x), r(object.scale.y), r(object.scale.z)],
  };
}

export function writeTransform(object: THREE.Object3D, t: Partial<TransformData>) {
  if (t.position) object.position.set(...t.position);
  if (t.rotation) object.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2]);
  if (t.scale) object.scale.set(...t.scale);
  object.updateMatrixWorld(true);
}

export class PatchRunner {
  readonly textures: TextureLibrary;
  readonly environment: EnvironmentEngine;
  private overrides = new Map<string, OverrideState>();
  private customs = new Map<string, CustomState>();
  private autoScaleNotified = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private manifest: ScenePatchManifest | null = null;
  private disposed = false;

  /** Untouched transform/visibility of every base node, captured before any edit. */
  private pristine = new WeakMap<THREE.Object3D, OverrideState["backup"]>();

  constructor(readonly host: PatchRunnerHost) {
    this.textures = new TextureLibrary(id => host.loadAssetBlob(id));
    this.environment = new EnvironmentEngine({
      handles: host.handles,
      resolveKey: key => host.index.get(key),
      loadAssetBlob: id => host.loadAssetBlob(id),
      log: host.log,
    });
    host.index.byKey.forEach(object => this.pristineOf(object));
  }

  /** Pristine state of a base node (snapshotted on first sight). */
  pristineOf(object: THREE.Object3D): OverrideState["backup"] {
    let p = this.pristine.get(object);
    if (!p) {
      p = { position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone(), visible: object.visible };
      this.pristine.set(object, p);
    }
    return p;
  }

  /** Restore a base node that the editor moved live but whose edit was never persisted. */
  resetToPristine(object: THREE.Object3D) {
    const p = this.pristineOf(object);
    object.position.copy(p.position);
    object.quaternion.copy(p.quaternion);
    object.scale.copy(p.scale);
    object.visible = p.visible;
    object.updateMatrixWorld(true);
  }

  get current() {
    return this.manifest;
  }

  /** Reconcile the scene to `manifest` (serialized; safe to call rapidly). */
  apply(manifest: ScenePatchManifest | null): Promise<void> {
    const run = async () => {
      if (this.disposed) return;
      this.manifest = manifest;
      const structureBefore = this.customs.size;
      // Lighting first: the lab's brightness/shadow hooks rewrite background, exposure and
      // every mesh's shadow flags, so environment and custom nodes are (re)asserted after.
      const lit = this.environment.applyLighting(manifest?.lighting);
      await this.environment.applyEnvironment(manifest?.environment, lit.brightnessCalled);
      const changed = await this.applyCustomNodes(manifest?.customNodes ?? [], manifest?.assets ?? []);
      await this.applyOverrides(this.effectiveOverrides(manifest));
      this.applyWaypoints(manifest?.waypoints ?? []);
      if (changed || structureBefore !== this.customs.size) this.host.onSceneChanged();
    };
    this.queue = this.queue.then(run, run).catch(error => {
      console.error("[Forge Studio] patch apply failed", error);
      this.host.log("error", `Patch apply failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    return this.queue;
  }

  /** Explicit node overrides + room-surface materials (explicit values win). */
  private effectiveOverrides(manifest: ScenePatchManifest | null): Record<string, ExistingNodeOverride> {
    const explicit = manifest?.nodeOverrides ?? {};
    const surfaces = manifest?.environment?.roomSurfaces;
    if (!surfaces) return explicit;
    const floor = this.host.handles.floor;
    const named = function* (index: SceneIndex): Generator<[string, string]> {
      for (const [key, object] of index.byKey) {
        if (!(object as THREE.Mesh).isMesh) continue;
        yield [key, object === floor && !object.name ? "room-floor" : object.name];
      }
    };
    return mergeSurfaceOverrides(explicit, surfaces, named(this.host.index));
  }

  /** True when `object` has a live override (so the editor knows edits are persisted there). */
  hasOverride(key: string) {
    return this.overrides.has(key);
  }

  // ─── Editor hooks (filled in by later phases) ───────────────────────────────

  /** Is this node locked against gizmo edits? */
  isLocked(key: string): boolean {
    return key.startsWith("custom:") ? !!this.customs.get(key.slice("custom:".length))?.node.locked : false;
  }

  customRoot(nodeId: string): THREE.Group | null {
    return this.customs.get(nodeId)?.root ?? null;
  }

  /** Scene object of a custom light (for selection/gizmo). */
  customLightObject(id: string): THREE.Object3D | null {
    return this.environment.customLightObject(id);
  }

  /** Show/hide edit-mode helpers (light gizmos etc.). */
  setHelpersVisible(visible: boolean) {
    this.environment.setHelpersVisible(visible);
  }

  /** Per-frame helper refresh while editing. */
  updateHelpers() {
    this.environment.updateHelpers();
  }

  /** Undo transient playtest effects (resolved hazards) when returning to Edit mode. */
  resetPlaytestState() {
    this.customs.forEach(state => {
      if (!state.resolved) return;
      state.resolved = false;
      state.root.userData.studioResolveAnim = null;
      writeTransform(state.root, state.node.transform);
      state.root.visible = state.node.visible;
      if (state.hitProxy) state.hitProxy.visible = true;
    });
  }

  // ─── Interactivity (spec §6) ─────────────────────────────────────────────────

  private syncInteractable(state: CustomState, node: CustomApparatusNode) {
    const binding = node.interactable?.enabled ? node.interactable : null;
    const json = JSON.stringify(binding);
    if (json === state.bindingJson && (!binding || state.interactable)) {
      if (state.interactable) state.interactable.label = binding!.label;
      return;
    }
    this.unregisterInteractable(state);
    state.bindingJson = json;
    if (!binding) return;
    const { root } = state;
    let target: THREE.Object3D = root;
    if (!binding.hoverGlow) {
      // The lab's hover loop boosts every emissive material under `mesh`; an invisible
      // bounding-box proxy (MeshBasicMaterial, no emissive) keeps clicks without the glow.
      const box = new THREE.Box3();
      root.updateMatrixWorld(true);
      const inverse = root.matrixWorld.clone().invert();
      root.traverse(o => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || mesh.userData[INTERNAL]) return;
        mesh.geometry.computeBoundingBox();
        box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse));
      });
      if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 0.15, 0), new THREE.Vector3(0.3, 0.3, 0.3));
      const size = box.getSize(new THREE.Vector3());
      const proxy = new THREE.Mesh(new THREE.BoxGeometry(size.x || 0.05, size.y || 0.05, size.z || 0.05), new THREE.MeshBasicMaterial({ visible: false }));
      box.getCenter(proxy.position);
      proxy.name = "studio-hit-proxy";
      proxy.userData[INTERNAL] = true;
      root.add(proxy);
      state.hitProxy = proxy;
      target = proxy;
    }
    const nodeId = node.id;
    const item: StudioInteractableLike = {
      id: binding.interactableId,
      label: binding.label,
      mesh: target,
      category: binding.category,
      walkDistance: binding.walkDistance,
      onClick: () => {
        const current = this.customs.get(nodeId);
        const live = current?.node.interactable;
        if (!current || !live?.enabled || current.resolved) return;
        if (!this.host.onCustomInteract) {
          this.host.log("info", `${live.label}: this lab has no interaction handler.`);
          return;
        }
        this.host.onCustomInteract(live as InteractableBinding, { nodeId, resolve: () => this.resolveCustom(nodeId), category: live.category });
      },
    };
    this.host.handles.interactables.push(item);
    state.interactable = item;
  }

  private unregisterInteractable(state: CustomState) {
    if (state.interactable) {
      const list = this.host.handles.interactables;
      const i = list.indexOf(state.interactable);
      if (i >= 0) list.splice(i, 1);
      state.interactable = undefined;
    }
    if (state.hitProxy) {
      state.hitProxy.removeFromParent();
      state.hitProxy.geometry.dispose();
      (state.hitProxy.material as THREE.Material).dispose();
      state.hitProxy = undefined;
    }
    state.bindingJson = "null";
  }

  /** Hazard fixed: shrink + sink the apparatus, then hide it (playtest only; reset on Edit). */
  private resolveCustom(nodeId: string) {
    const state = this.customs.get(nodeId);
    if (!state || state.resolved) return;
    state.resolved = true;
    const { root } = state;
    if (state.hitProxy) state.hitProxy.visible = false;
    const from = root.scale.clone();
    const y0 = root.position.y;
    const start = performance.now();
    const token = {};
    root.userData.studioResolveAnim = token;
    const step = () => {
      if (root.userData.studioResolveAnim !== token || !state.resolved) return;
      const t = Math.min(1, (performance.now() - start) / 450);
      const k = 1 - t * t;
      root.scale.copy(from).multiplyScalar(Math.max(0.001, k));
      root.position.y = y0 - t * 0.05;
      if (t < 1) requestAnimationFrame(step);
      else root.visible = false;
    };
    requestAnimationFrame(step);
  }

  // ─── Waypoints ──────────────────────────────────────────────────────────────

  private waypointsJson: string | null = null;

  private applyWaypoints(patch: WaypointPatch[]) {
    const hook = this.host.waypoints;
    if (!hook) return;
    const merged = mergeWaypoints(hook.base, patch);
    const json = JSON.stringify(merged);
    if (this.waypointsJson === null) this.waypointsJson = JSON.stringify(hook.base);
    if (json === this.waypointsJson) return;
    this.waypointsJson = json;
    hook.set(merged);
  }

  dispose() {
    this.disposed = true;
    this.overrides.forEach(state => this.revertOverride(state));
    this.overrides.clear();
    this.customs.forEach(state => this.removeCustom(state));
    this.customs.clear();
    this.applyWaypoints([]);
    this.environment.dispose();
    this.textures.dispose();
  }

  // ─── Custom apparatus ──────────────────────────────────────────────────────

  private recordFor(assetId: string, assets: AssetRecord[]): AssetRecord | undefined {
    return assets.find(a => a.id === assetId) ?? STARTER_ASSETS.find(a => a.id === assetId);
  }

  /** Returns true when nodes were added or removed. */
  private async applyCustomNodes(nodes: CustomApparatusNode[], assets: AssetRecord[]): Promise<boolean> {
    let changed = false;
    const nextIds = new Set(nodes.map(n => n.id));
    for (const [id, state] of this.customs) {
      if (!nextIds.has(id)) {
        this.removeCustom(state);
        this.customs.delete(id);
        changed = true;
      }
    }
    for (const node of nodes) {
      let state = this.customs.get(node.id);
      if (!state || state.assetId !== node.assetId) {
        if (state) this.removeCustom(state);
        state = await this.loadCustom(node, assets);
        if (this.disposed) {
          this.removeCustom(state);
          return changed;
        }
        this.customs.set(node.id, state);
        changed = true;
      }
      await this.updateCustom(state, node);
    }
    return changed;
  }

  private async loadCustom(node: CustomApparatusNode, assets: AssetRecord[]): Promise<CustomState> {
    const root = new THREE.Group();
    root.name = node.name;
    root.userData[CUSTOM_ID] = node.id;
    root.userData[KEY] = `custom:${node.id}`;
    root.userData[LABEL] = node.name;
    let placeholder = false;
    const record = this.recordFor(node.assetId, assets);
    try {
      if (!record) throw new Error(`asset ${node.assetId} is not in the manifest`);
      const blob = record.format === "procedural" ? null : await this.host.loadAssetBlob(node.assetId);
      if (record.format !== "procedural" && !blob) throw new Error(`asset ${record.name} could not be loaded`);
      const raw = await parseModel(blob ? await blob.arrayBuffer() : null, record.format, record.id);
      const { model, normalization } = normalizeModel(raw, { cast: node.castShadow, receive: node.receiveShadow });
      root.add(model);
      if (normalization.autoScaled && !this.autoScaleNotified.has(node.assetId)) {
        this.autoScaleNotified.add(node.assetId);
        const from = normalization.originalMaxDimension;
        this.host.log("info", `Auto-scaled large model "${record.name}" from ${from >= 10 ? Math.round(from) : from.toFixed(1)}m → ${(from * normalization.scale).toFixed(1)}m. Adjust in Transform panel.`);
      }
    } catch (error) {
      placeholder = true;
      this.host.log("warn", `${node.name}: ${error instanceof Error ? error.message : String(error)} — showing a placeholder.`);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 0.25), new THREE.MeshStandardMaterial({ color: 0xf87171, wireframe: true }));
      box.position.y = 0.125;
      root.add(box);
    }
    const baseMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    root.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) baseMaterials.set(mesh, mesh.material as THREE.Material | THREE.Material[]);
    });
    this.host.handles.scene.add(root);
    return { node, root, assetId: node.assetId, baseMaterials, materialJson: "", placeholder, bindingJson: "null", resolved: false };
  }

  private async updateCustom(state: CustomState, node: CustomApparatusNode) {
    const { root } = state;
    state.node = node;
    root.name = node.name;
    root.userData[LABEL] = node.name;
    if (!state.resolved) {
      writeTransform(root, node.transform);
      root.visible = node.visible;
    }
    root.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = node.castShadow;
      mesh.receiveShadow = node.receiveShadow;
    });
    this.syncInteractable(state, node);
    const materialJson = JSON.stringify(node.materialOverride ?? null);
    if (materialJson !== state.materialJson) {
      state.materialJson = materialJson;
      const textures = await this.textures.resolve(node.materialOverride);
      state.baseMaterials.forEach((base, mesh) => {
        if (mesh.material !== base) disposeMaterialValue(mesh.material as THREE.Material | THREE.Material[]);
        if (!node.materialOverride) {
          mesh.material = base;
          return;
        }
        const clone = cloneMaterialValue(base);
        (Array.isArray(clone) ? clone : [clone]).forEach(m => applyMaterialOverride(m, node.materialOverride!, textures));
        mesh.material = clone;
      });
      releaseResolvedTextures(textures);
    }
  }

  private removeCustom(state: CustomState) {
    this.unregisterInteractable(state);
    state.root.removeFromParent();
    // Dispose override clones first, then the load-time materials/geometries/textures.
    state.baseMaterials.forEach((base, mesh) => {
      if (mesh.material !== base) {
        disposeMaterialValue(mesh.material as THREE.Material | THREE.Material[]);
        mesh.material = base;
      }
    });
    disposeObjectDeep(state.root);
    state.baseMaterials.clear();
  }

  // ─── Existing-node overrides ───────────────────────────────────────────────

  private async applyOverrides(next: Record<string, ExistingNodeOverride>) {
    for (const [key, state] of this.overrides) {
      if (!next[key]) {
        this.revertOverride(state);
        this.overrides.delete(key);
      }
    }
    for (const [key, override] of Object.entries(next)) {
      const json = JSON.stringify(override);
      const existing = this.overrides.get(key);
      if (existing && existing.json === json) continue;
      const object = this.host.index.get(key) ?? existing?.object;
      if (!object) {
        this.host.log("warn", `Override target not found: ${key}`);
        continue;
      }
      if (existing) {
        this.revertOverride(existing);
        this.overrides.delete(key);
      }
      const state: OverrideState = {
        object,
        json,
        backup: this.pristineOf(object),
        materials: new Map(),
      };
      this.overrides.set(key, state);
      this.resetToPristine(object);
      if (override.transform) writeTransform(object, override.transform);
      if (override.visible !== undefined) object.visible = override.visible;
      if (override.replacedByCustomNodeId) object.visible = false;
      if (override.materialOverride) {
        const textures = await this.textures.resolve(override.materialOverride);
        object.traverse(o => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh || mesh.userData[INTERNAL] || !mesh.material) return;
          state.materials.set(mesh, mesh.material as THREE.Material | THREE.Material[]);
          const clone = cloneMaterialValue(mesh.material as THREE.Material | THREE.Material[]);
          (Array.isArray(clone) ? clone : [clone]).forEach(m => applyMaterialOverride(m, override.materialOverride!, textures));
          mesh.material = clone;
        });
        releaseResolvedTextures(textures);
      }
    }
  }

  private revertOverride(state: OverrideState) {
    const { object, backup } = state;
    object.position.copy(backup.position);
    object.quaternion.copy(backup.quaternion);
    object.scale.copy(backup.scale);
    object.visible = backup.visible;
    object.updateMatrixWorld(true);
    state.materials.forEach((original, mesh) => {
      disposeMaterialValue(mesh.material as THREE.Material | THREE.Material[]);
      mesh.material = original;
    });
    state.materials.clear();
  }
}
