
/**
 * Model import & normalization pipeline (spec §5.2).
 *
 *   .glb / .gltf → GLTFLoader (+ DRACO via setDracoDecoderPath(), + Meshopt)
 *   .obj         → OBJLoader
 *   .fbx         → FBXLoader
 *   procedural   → lib/studio/starter-apparatus
 *
 * Normalization: wrap in a clean Group, move the bottom-centre of the bounding
 * box to the origin (pivot at base), auto-scale absurdly large models
 * (> 4 m, typically cm/mm exports) down to ~0.5 m, clone every mesh material,
 * and apply shadow flags. Loaders are imported lazily so labs that never use
 * the Studio never download them.
 */

import * as THREE from "three";
import { createStarterApparatus, starterKindOf } from "./starter-apparatus.js";
import type { AssetFormat, Vec3 } from "./types.js";

export const MAX_SANE_DIMENSION = 4.0;
export const AUTO_SCALE_TARGET = 0.5;

export interface Normalization {
  /** Translation applied to the (scaled) model so its base-centre sits at the origin. */
  offset: Vec3;
  /** Uniform scale applied to the model (1 unless auto-scaled). */
  scale: number;
  autoScaled: boolean;
  originalMaxDimension: number;
}

/** Pure normalization math (unit-tested): bottom-centre pivot + unit sanity scaling. */
export function computeNormalization(min: Vec3, max: Vec3, maxSane = MAX_SANE_DIMENSION, target = AUTO_SCALE_TARGET): Normalization {
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const maxDim = Math.max(size[0], size[1], size[2]);
  const finite = Number.isFinite(maxDim) && maxDim > 0;
  const autoScaled = finite && maxDim > maxSane;
  const scale = autoScaled ? target / maxDim : 1;
  const cx = (min[0] + max[0]) / 2;
  const cz = (min[2] + max[2]) / 2;
  const offset: Vec3 = finite ? [-cx * scale, -min[1] * scale, -cz * scale] : [0, 0, 0];
  return { offset: offset.map(n => (Object.is(n, -0) ? 0 : n)) as Vec3, scale, autoScaled, originalMaxDimension: finite ? maxDim : 0 };
}

let dracoLoader: import("three/examples/jsm/loaders/DRACOLoader.js").DRACOLoader | null = null;
let dracoDecoderPath = "https://www.gstatic.com/draco/versioned/decoders/1.5.7/";

/** Folder holding draco_decoder.{js,wasm} (the Studio serves its own copy at /draco/). */
export function setDracoDecoderPath(path: string) {
  dracoDecoderPath = path.endsWith("/") ? path : `${path}/`;
  dracoLoader?.setDecoderPath(dracoDecoderPath);
}

async function parseGltf(data: ArrayBuffer): Promise<THREE.Object3D> {
  const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
    import("three/examples/jsm/loaders/GLTFLoader.js"),
    import("three/examples/jsm/loaders/DRACOLoader.js"),
    import("three/examples/jsm/libs/meshopt_decoder.module.js"),
  ]);
  if (!dracoLoader) {
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(dracoDecoderPath);
  }
  const loader = new GLTFLoader();
  loader.setDRACOLoader(dracoLoader);
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(data, "");
  return gltf.scene;
}

/** Parse raw bytes into a Three.js object graph (no normalization). */
export async function parseModel(data: ArrayBuffer | null, format: AssetFormat, assetId?: string): Promise<THREE.Object3D> {
  if (format === "procedural") {
    const kind = assetId ? starterKindOf(assetId) : null;
    if (!kind) throw new Error(`Unknown starter apparatus ${assetId}`);
    return createStarterApparatus(kind);
  }
  if (!data) throw new Error("Missing model data");
  switch (format) {
    case "glb":
    case "gltf":
      return parseGltf(data);
    case "obj": {
      const { OBJLoader } = await import("three/examples/jsm/loaders/OBJLoader.js");
      return new OBJLoader().parse(new TextDecoder().decode(data));
    }
    case "fbx": {
      const { FBXLoader } = await import("three/examples/jsm/loaders/FBXLoader.js");
      return new FBXLoader().parse(data, "");
    }
    default:
      throw new Error(`Unsupported model format: ${format}`);
  }
}

export interface NormalizedModel {
  /** Clean wrapper group (custom node root goes on top of this). */
  model: THREE.Group;
  normalization: Normalization;
}

/** Apply the mandatory normalization steps to a parsed model. */
export function normalizeModel(raw: THREE.Object3D, shadows: { cast: boolean; receive: boolean } = { cast: true, receive: true }): NormalizedModel {
  const model = new THREE.Group();
  model.name = "studio-normalized";
  model.add(raw);
  raw.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(raw);
  const n = box.isEmpty()
    ? computeNormalization([0, 0, 0], [0, 0, 0])
    : computeNormalization(box.min.toArray() as Vec3, box.max.toArray() as Vec3);
  raw.scale.multiplyScalar(n.scale);
  raw.position.multiplyScalar(n.scale);
  raw.position.add(new THREE.Vector3(...n.offset));
  raw.updateMatrixWorld(true);
  raw.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // ChemLab rule: one material instance per mesh (hover-glow mutates emissive per material).
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(m => m.clone()) : (mesh.material as THREE.Material).clone();
    mesh.castShadow = shadows.cast;
    mesh.receiveShadow = shadows.receive;
  });
  return { model, normalization: n };
}

// ─── Offscreen thumbnails (Studio side) ─────────────────────────────────────

let thumbRenderer: THREE.WebGLRenderer | null = null;

/** Render a 256×256 preview of an object (does not dispose the object). */
export function renderThumbnail(object: THREE.Object3D, size = 256): string {
  if (!thumbRenderer) {
    thumbRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    thumbRenderer.setPixelRatio(1);
    thumbRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  thumbRenderer.setSize(size, size, false);
  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xffffff, 0x445066, 1.6);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(2, 3, 2.5);
  scene.add(hemi, key);
  const parent = object.parent;
  scene.add(object);
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const sphere = box.isEmpty() ? new THREE.Sphere(new THREE.Vector3(), 0.5) : box.getBoundingSphere(new THREE.Sphere());
  const camera = new THREE.PerspectiveCamera(35, 1, 0.001, 1000);
  const dist = (Math.max(sphere.radius, 0.01) / Math.sin(THREE.MathUtils.degToRad(17.5))) * 1.05;
  camera.position.copy(sphere.center).add(new THREE.Vector3(0.75, 0.55, 1).normalize().multiplyScalar(dist));
  camera.lookAt(sphere.center);
  thumbRenderer.setClearColor(0x000000, 0);
  thumbRenderer.render(scene, camera);
  const url = thumbRenderer.domElement.toDataURL("image/webp", 0.85);
  scene.remove(object);
  if (parent) parent.add(object);
  hemi.dispose();
  key.dispose();
  return url;
}

export function disposeThumbnailRenderer() {
  thumbRenderer?.dispose();
  thumbRenderer?.forceContextLoss();
  thumbRenderer = null;
}
