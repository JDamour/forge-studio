/**
 * Deterministic node keys for procedural lab scenes (spec §4.2):
 *   1. interactable meshes → "interactable:<id>"
 *   2. uniquely named objects (e.g. "room-floor") → "name:<name>"
 *   3. everything else → structural "path:0/4/2" (child indices from the scene root)
 * Custom apparatus roots use "custom:<nodeId>"; studio helpers are excluded.
 */

import * as THREE from "three";
import type { SceneNodeKind, SceneTreeNode } from "./types.js";
import type { StudioInteractableLike } from "./bridge.js";

export const KEY = "studioKey";
export const LABEL = "studioLabel";
export const INTERNAL = "studioInternal";
export const CUSTOM_ID = "studioCustomNodeId";
/** Set on lights created by the Studio lighting engine (selected as "light:<id>", not indexed). */
export const CUSTOM_LIGHT_ID = "studioCustomLightId";
/** Pick-proxy flag: internal helper meshes that stand in for something selectable (lights). */
export const PICK_KEY = "studioPickKey";

export function markInternal<T extends THREE.Object3D>(object: T): T {
  object.userData[INTERNAL] = true;
  return object;
}

export function isInternal(object: THREE.Object3D): boolean {
  let o: THREE.Object3D | null = object;
  while (o) {
    if (o.userData[INTERNAL]) return true;
    o = o.parent;
  }
  return false;
}

/** Skipped from indexing: studio helpers, the player camera rig, waypoint markers, bare Object3D (spot targets). */
function isIndexable(object: THREE.Object3D): boolean {
  if (object.userData[INTERNAL] || object.userData[CUSTOM_LIGHT_ID]) return false;
  if ((object as THREE.Camera).isCamera) return false;
  if (object.name === "waypoints") return false;
  if (object.getObjectByProperty("isCamera", true)) return false;
  const isMesh = (object as THREE.Mesh).isMesh;
  const isLight = (object as THREE.Light).isLight;
  const isGroup = (object as THREE.Group).isGroup;
  const isPoints = (object as THREE.Points).isPoints;
  const isLine = (object as THREE.Line).isLine;
  return !!(isMesh || isLight || isGroup || isPoints || isLine);
}

export class SceneIndex {
  readonly byKey = new Map<string, THREE.Object3D>();

  constructor(
    private scene: THREE.Scene,
    private interactables: StudioInteractableLike[],
  ) {
    this.refresh();
  }

  /** Assign keys to any object that does not have one yet (existing keys are stable). */
  refresh() {
    for (const item of this.interactables) {
      if (item.mesh.userData[INTERNAL]) continue; // studio hit proxies
      if (!item.mesh.userData[KEY]) {
        item.mesh.userData[KEY] = item.mesh.userData[CUSTOM_ID] ? `custom:${item.mesh.userData[CUSTOM_ID]}` : `interactable:${item.id}`;
        item.mesh.userData[LABEL] = item.label;
      }
    }
    const nameCounts = new Map<string, number>();
    this.scene.traverse(o => {
      if (o.name) nameCounts.set(o.name, (nameCounts.get(o.name) ?? 0) + 1);
    });

    this.byKey.clear();
    const walk = (parent: THREE.Object3D, path: number[]) => {
      parent.children.forEach((child, index) => {
        if (!isIndexable(child)) return;
        const childPath = [...path, index];
        if (!child.userData[KEY]) {
          if (child.userData[CUSTOM_ID]) child.userData[KEY] = `custom:${child.userData[CUSTOM_ID]}`;
          else if (child.name && nameCounts.get(child.name) === 1) child.userData[KEY] = `name:${child.name}`;
          else child.userData[KEY] = `path:${childPath.join("/")}`;
        }
        this.byKey.set(child.userData[KEY] as string, child);
        // Custom apparatus are atomic in the outliner; don't index their internals.
        if (!child.userData[CUSTOM_ID]) walk(child, childPath);
      });
    };
    walk(this.scene, []);
  }

  get(key: string): THREE.Object3D | undefined {
    return this.byKey.get(key);
  }

  keyOf(object: THREE.Object3D): string | undefined {
    return object.userData[KEY] as string | undefined;
  }

  tree(): SceneTreeNode[] {
    const nodes: SceneTreeNode[] = [];
    const interactableIdByMesh = new Map(this.interactables.map(i => [i.mesh, i.id]));
    this.byKey.forEach((object, key) => {
      const parentKey = object.parent && object.parent !== this.scene ? ((object.parent.userData[KEY] as string) ?? null) : null;
      nodes.push({
        key,
        label: labelFor(object),
        type: object.type,
        parentKey,
        kind: kindFor(object, interactableIdByMesh),
        visible: object.visible,
        interactableId: interactableIdByMesh.get(object),
        customNodeId: object.userData[CUSTOM_ID] as string | undefined,
      });
    });
    return nodes;
  }
}

const ROOM_PREFIXES = ["room-", "floor-grid", "accent-stripe", "ceiling-lamp", "lab-bench"];

function kindFor(object: THREE.Object3D, interactables: Map<THREE.Object3D, string>): SceneNodeKind {
  if (object.userData[CUSTOM_ID]) return "custom";
  if ((object as THREE.Light).isLight) return "light";
  if (interactables.has(object)) return "interactable";
  let o: THREE.Object3D | null = object.parent;
  while (o) {
    if (interactables.has(o)) return "interactable";
    o = o.parent;
  }
  if (object.name && ROOM_PREFIXES.some(p => object.name.startsWith(p))) return "room";
  return "object";
}

export function labelFor(object: THREE.Object3D): string {
  const explicit = object.userData[LABEL] as string | undefined;
  if (explicit) return explicit;
  if (object.name) return prettify(object.name);
  const mesh = object as THREE.Mesh;
  if (mesh.isMesh && mesh.geometry) return `${mesh.geometry.type.replace(/Geometry$/, "")} mesh`;
  return object.type;
}

function prettify(name: string): string {
  return name.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}
