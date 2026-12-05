
/**
 * Material helpers shared by the patch runner, model loader and environment
 * engine. Enforces the ChemLab material rules:
 *   - never mutate a shared material: clone first, keep the original for restore
 *   - one material instance per mesh (hover-glow mutates emissiveIntensity)
 *   - dispose clones and their texture instances when they are replaced
 */

import * as THREE from "three";
import type { MaterialOverride } from "./types.js";

type AnyMaterial = THREE.Material & {
  color?: THREE.Color;
  emissive?: THREE.Color;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  wireframe?: boolean;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  roughnessMap?: THREE.Texture | null;
};

const OWNED_TEXTURES = "studioOwnedTextures";

export function cloneMaterialValue(material: THREE.Material | THREE.Material[]): THREE.Material | THREE.Material[] {
  return Array.isArray(material) ? material.map(m => m.clone()) : material.clone();
}

export function forEachMaterial(material: THREE.Material | THREE.Material[] | undefined, fn: (m: THREE.Material) => void) {
  if (!material) return;
  if (Array.isArray(material)) material.forEach(fn);
  else fn(material);
}

/** Dispose a material plus any texture instances the Studio created for it. */
export function disposeMaterial(material: THREE.Material) {
  const owned = material.userData[OWNED_TEXTURES] as THREE.Texture[] | undefined;
  owned?.forEach(t => t.dispose());
  material.dispose();
}

export function disposeMaterialValue(material: THREE.Material | THREE.Material[] | undefined) {
  forEachMaterial(material, disposeMaterial);
}

/** Dispose every geometry/material/texture below `root` (custom apparatus teardown). */
export function disposeObjectDeep(root: THREE.Object3D, options: { disposeTextures?: boolean } = {}) {
  root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    forEachMaterial(mesh.material as THREE.Material | THREE.Material[] | undefined, m => {
      if (options.disposeTextures !== false) {
        const am = m as AnyMaterial & Record<string, unknown>;
        for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap", "bumpMap"]) {
          const tex = am[key] as THREE.Texture | null | undefined;
          if (tex && (tex as THREE.Texture).isTexture) tex.dispose();
        }
      }
      disposeMaterial(m);
    });
  });
}

export function summarizeMaterial(material: THREE.Material | undefined) {
  if (!material) return {};
  const m = material as AnyMaterial;
  return {
    color: m.color ? `#${m.color.getHexString()}` : undefined,
    emissive: m.emissive ? `#${m.emissive.getHexString()}` : undefined,
    emissiveIntensity: m.emissiveIntensity,
    roughness: m.roughness,
    metalness: m.metalness,
    opacity: m.opacity,
    transparent: m.transparent,
    wireframe: m.wireframe,
  };
}

/** Loads image assets once, hands out per-material clones with their own repeat. */
export class TextureLibrary {
  private base = new Map<string, Promise<THREE.Texture | null>>();

  constructor(private load: (assetId: string) => Promise<Blob | null>) {}

  private getBase(assetId: string): Promise<THREE.Texture | null> {
    let p = this.base.get(assetId);
    if (!p) {
      p = this.load(assetId).then(async blob => {
        if (!blob) return null;
        const bitmap = await createImageBitmap(blob, { imageOrientation: "flipY" }).catch(() => null);
        if (!bitmap) return null;
        const tex = new THREE.Texture(bitmap as unknown as HTMLImageElement);
        tex.flipY = false; // already flipped by createImageBitmap
        tex.needsUpdate = true;
        return tex;
      });
      this.base.set(assetId, p);
    }
    return p;
  }

  async instance(assetId: string, repeat: [number, number] | undefined, colorSpace: THREE.ColorSpace): Promise<THREE.Texture | null> {
    const base = await this.getBase(assetId);
    if (!base) return null;
    const tex = base.clone();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat?.[0] ?? 1, repeat?.[1] ?? 1);
    tex.colorSpace = colorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  /** Resolve all texture instances an override needs (keyed by material slot). */
  async resolve(override: MaterialOverride | undefined): Promise<ResolvedTextures> {
    const out: ResolvedTextures = {};
    if (!override) return out;
    const r = override.uvRepeat;
    if (override.mapAssetId) out.map = await this.instance(override.mapAssetId, r, THREE.SRGBColorSpace);
    if (override.normalMapAssetId) out.normalMap = await this.instance(override.normalMapAssetId, r, THREE.NoColorSpace);
    if (override.roughnessMapAssetId) out.roughnessMap = await this.instance(override.roughnessMapAssetId, r, THREE.NoColorSpace);
    return out;
  }

  dispose() {
    this.base.forEach(p => p.then(t => t?.dispose()));
    this.base.clear();
  }
}

export interface ResolvedTextures {
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  roughnessMap?: THREE.Texture | null;
}

/**
 * Apply a MaterialOverride to a (cloned!) material in place. Texture instances
 * passed in become owned by this material and are disposed with it.
 * Each material receives its own texture clones so disposal stays independent.
 */
export function applyMaterialOverride(material: THREE.Material, override: MaterialOverride, textures: ResolvedTextures = {}) {
  const m = material as AnyMaterial;
  if (override.color && m.color) m.color.set(override.color);
  if (override.emissive && m.emissive) m.emissive.set(override.emissive);
  if (override.emissiveIntensity !== undefined && m.emissiveIntensity !== undefined) {
    m.emissiveIntensity = override.emissiveIntensity;
    // Keep the lab's hover-glow baseline in sync so the glow restores to the new value.
    if (m.userData.origEmissive !== undefined) m.userData.origEmissive = override.emissiveIntensity;
  }
  if (override.roughness !== undefined && m.roughness !== undefined) m.roughness = override.roughness;
  if (override.metalness !== undefined && m.metalness !== undefined) m.metalness = override.metalness;
  if (override.opacity !== undefined) m.opacity = override.opacity;
  if (override.transparent !== undefined) m.transparent = override.transparent;
  else if (override.opacity !== undefined && override.opacity < 1) m.transparent = true;
  if (override.wireframe !== undefined && m.wireframe !== undefined) m.wireframe = override.wireframe;

  const owned: THREE.Texture[] = (m.userData[OWNED_TEXTURES] as THREE.Texture[]) ?? [];
  const slots = ["map", "normalMap", "roughnessMap"] as const;
  for (const slot of slots) {
    const tex = textures[slot];
    if (!tex || !(slot in m)) continue;
    const mine = tex.clone();
    mine.needsUpdate = true;
    owned.push(mine);
    m[slot] = mine;
  }
  m.userData[OWNED_TEXTURES] = owned;
  m.needsUpdate = true;
}

/** Throw away the transient texture instances handed to applyMaterialOverride. */
export function releaseResolvedTextures(textures: ResolvedTextures) {
  Object.values(textures).forEach(t => t?.dispose());
}
