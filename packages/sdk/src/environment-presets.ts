/**
 * Environment presets & room-surface targeting (spec §5.3). Pure data + pure
 * helpers so they can be unit-tested and shared by the Studio UI, the lab
 * runtime and the TypeScript code exporter.
 */

import type {
  EnvironmentPatch,
  EnvironmentPresetId,
  ExistingNodeOverride,
  LightConfig,
  LightingPatch,
  LightType,
  MaterialOverride,
  RoomSurfaceId,
  RoomSurfaces,
  Vec3,
} from "./types.js";

/** Lab-safety look (also the fallback when a lab does not report its own baseline). */
export function defaultEnvironment(): EnvironmentPatch {
  return {
    preset: "default",
    backgroundType: "color",
    backgroundColor: "#c8d2e0",
    backgroundColor2: "#8f9bb0",
    hdriAssetId: null,
    useHdriAsBackground: true,
    environmentIntensity: 1,
    backgroundBlurriness: 0,
    fogEnabled: true,
    fogColor: "#c8d2e0",
    fogNear: 22,
    fogFar: 50,
    toneMapping: "ACESFilmic",
    toneMappingExposure: 1.05,
    showFloorGrid: true,
  };
}

export function defaultLighting(): LightingPatch {
  return { globalBrightness: 1, shadowsEnabled: true, overrideBaseLights: false, lights: [] };
}

export interface EnvironmentPreset {
  id: Exclude<EnvironmentPresetId, "default">;
  label: string;
  description: string;
  swatch: [string, string, string];
  environment: Omit<EnvironmentPatch, "preset">;
  brightness: number;
  /** Extra lights added by the preset (ids are prefixed "light_preset_"). */
  lights: Omit<LightConfig, "id">[];
}

const surface = (color: string, roughness?: number, metalness?: number): MaterialOverride => ({
  color,
  ...(roughness !== undefined ? { roughness } : {}),
  ...(metalness !== undefined ? { metalness } : {}),
});

export const ENVIRONMENT_PRESETS: EnvironmentPreset[] = [
  {
    id: "modern-clean",
    label: "Modern Clean",
    description: "Bright white lab, soft gradient sky, cyan accents.",
    swatch: ["#eef3f8", "#ffffff", "#22d3ee"],
    brightness: 1.1,
    lights: [],
    environment: {
      backgroundType: "gradient",
      backgroundColor: "#f3f6fa",
      backgroundColor2: "#c9d3df",
      hdriAssetId: null,
      useHdriAsBackground: false,
      environmentIntensity: 1,
      backgroundBlurriness: 0,
      fogEnabled: true,
      fogColor: "#e6ebf2",
      fogNear: 20,
      fogFar: 55,
      toneMapping: "ACESFilmic",
      toneMappingExposure: 1.1,
      showFloorGrid: true,
      roomSurfaces: {
        floor: surface("#cfd6e0", 0.45, 0.05),
        walls: surface("#f4f6f9", 0.85),
        ceiling: surface("#ffffff", 0.8),
        benchTop: surface("#ffffff", 0.25, 0.05),
        benchEdge: surface("#3a4250", 0.4),
        accentStripeColor: "#22d3ee",
      },
    },
  },
  {
    id: "dark-cyber",
    label: "Dark Cyber",
    description: "Night-mode lab with neon magenta/cyan rim light.",
    swatch: ["#05060c", "#1c2130", "#ff2bd6"],
    brightness: 0.55,
    lights: [
      { name: "Neon Magenta", type: "point", enabled: true, color: "#ff2bd6", intensity: 2.2, position: [-3.5, 2.6, -2], distance: 12, castShadow: false },
      { name: "Neon Cyan", type: "point", enabled: true, color: "#22d3ee", intensity: 2.0, position: [3.5, 2.6, 2], distance: 12, castShadow: false },
    ],
    environment: {
      backgroundType: "gradient",
      backgroundColor: "#0b0d18",
      backgroundColor2: "#020308",
      hdriAssetId: null,
      useHdriAsBackground: false,
      environmentIntensity: 0.6,
      backgroundBlurriness: 0,
      fogEnabled: true,
      fogColor: "#05060c",
      fogNear: 10,
      fogFar: 34,
      toneMapping: "ACESFilmic",
      toneMappingExposure: 1.0,
      showFloorGrid: true,
      roomSurfaces: {
        floor: surface("#12151f", 0.35, 0.4),
        walls: surface("#161a26", 0.7, 0.1),
        ceiling: surface("#0d1018", 0.9),
        benchTop: surface("#1c2130", 0.3, 0.3),
        benchEdge: surface("#0a0c12", 0.5),
        accentStripeColor: "#ff2bd6",
      },
    },
  },
  {
    id: "university-wood",
    label: "University Wood",
    description: "Warm teaching lab with timber benches.",
    swatch: ["#e8dcc8", "#8b5a2b", "#d4a24c"],
    brightness: 1.0,
    lights: [{ name: "Warm Fill", type: "point", enabled: true, color: "#ffcf8a", intensity: 1.2, position: [0, 3.2, 1.5], distance: 14, castShadow: false }],
    environment: {
      backgroundType: "color",
      backgroundColor: "#e6d9c4",
      backgroundColor2: "#bfa98a",
      hdriAssetId: null,
      useHdriAsBackground: false,
      environmentIntensity: 1,
      backgroundBlurriness: 0,
      fogEnabled: true,
      fogColor: "#e6d9c4",
      fogNear: 18,
      fogFar: 48,
      toneMapping: "ACESFilmic",
      toneMappingExposure: 1.05,
      showFloorGrid: false,
      roomSurfaces: {
        floor: surface("#8b5a2b", 0.7, 0),
        walls: surface("#efe6d6", 0.9),
        ceiling: surface("#f5efe4", 0.85),
        benchTop: surface("#5c3a1e", 0.55, 0),
        benchEdge: surface("#3b2615", 0.6),
        accentStripeColor: "#d4a24c",
      },
    },
  },
  {
    id: "industrial-plant",
    label: "Industrial Plant",
    description: "Steel surfaces, hazy air, amber safety accents.",
    swatch: ["#8a929c", "#5b6068", "#f5a524"],
    brightness: 0.9,
    lights: [],
    environment: {
      backgroundType: "color",
      backgroundColor: "#8a929c",
      backgroundColor2: "#5b6068",
      hdriAssetId: null,
      useHdriAsBackground: false,
      environmentIntensity: 1,
      backgroundBlurriness: 0,
      fogEnabled: true,
      fogColor: "#8a929c",
      fogNear: 12,
      fogFar: 40,
      toneMapping: "ACESFilmic",
      toneMappingExposure: 1.0,
      showFloorGrid: true,
      roomSurfaces: {
        floor: surface("#5b6068", 0.8, 0.3),
        walls: surface("#9aa0a8", 0.6, 0.2),
        ceiling: surface("#6b7078", 0.8),
        benchTop: surface("#b8bcc4", 0.35, 0.7),
        benchEdge: surface("#2e3238", 0.5, 0.4),
        accentStripeColor: "#f5a524",
      },
    },
  },
  {
    id: "studio-minimal",
    label: "Studio Minimal",
    description: "Neutral seamless backdrop for screenshots.",
    swatch: ["#f4f4f5", "#e4e4e7", "#a1a1aa"],
    brightness: 1.15,
    lights: [],
    environment: {
      backgroundType: "color",
      backgroundColor: "#f4f4f5",
      backgroundColor2: "#d4d4d8",
      hdriAssetId: null,
      useHdriAsBackground: false,
      environmentIntensity: 1,
      backgroundBlurriness: 0,
      fogEnabled: false,
      fogColor: "#f4f4f5",
      fogNear: 22,
      fogFar: 60,
      toneMapping: "Neutral",
      toneMappingExposure: 1.0,
      showFloorGrid: false,
      roomSurfaces: {
        floor: surface("#e4e4e7", 0.6, 0),
        walls: surface("#fafafa", 0.9),
        ceiling: surface("#ffffff", 0.9),
        benchTop: surface("#ffffff", 0.4, 0),
        benchEdge: surface("#a1a1aa", 0.5),
        accentStripeColor: "#a1a1aa",
      },
    },
  },
];

export const PRESET_LIGHT_PREFIX = "light_preset_";

/**
 * Apply a preset to the current environment/lighting. "default" removes the
 * environment patch and preset lights (other custom lights are kept).
 */
export function applyEnvironmentPreset(
  id: EnvironmentPresetId,
  current: { environment?: EnvironmentPatch; lighting?: LightingPatch },
): { environment?: EnvironmentPatch; lighting?: LightingPatch } {
  const keptLights = (current.lighting?.lights ?? []).filter(l => !l.id.startsWith(PRESET_LIGHT_PREFIX));
  if (id === "default") {
    const lighting = current.lighting ? { ...current.lighting, globalBrightness: 1, lights: keptLights } : undefined;
    return { environment: undefined, lighting: lighting && isNeutralLighting(lighting) ? undefined : lighting };
  }
  const preset = ENVIRONMENT_PRESETS.find(p => p.id === id);
  if (!preset) return current;
  const hdri = current.environment?.hdriAssetId ?? null;
  const environment: EnvironmentPatch = { ...structuredCloneJson(preset.environment), preset: id, hdriAssetId: hdri };
  const lighting: LightingPatch = {
    ...(current.lighting ?? defaultLighting()),
    globalBrightness: preset.brightness,
    lights: [...keptLights, ...preset.lights.map((l, i) => ({ ...structuredCloneJson(l), id: `${PRESET_LIGHT_PREFIX}${id}_${i}` }))],
  };
  return { environment, lighting };
}

export function isNeutralLighting(l: LightingPatch): boolean {
  return l.globalBrightness === 1 && l.shadowsEnabled && !l.overrideBaseLights && l.lights.length === 0;
}

function structuredCloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

// ─── Room surfaces → per-mesh material overrides ────────────────────────────

/** Object names (exact or prefix*) that make up each room surface. */
export const ROOM_SURFACE_TARGETS: Record<RoomSurfaceId, string[]> = {
  floor: ["room-floor"],
  walls: ["room-wall-*"],
  ceiling: ["room-ceiling"],
  benchTop: ["lab-bench-top"],
  benchEdge: ["lab-bench-leg", "lab-bench-cabinet"],
};
export const ACCENT_STRIPE_TARGETS = ["accent-stripe*"];

export function matchesTarget(name: string, patterns: string[]): boolean {
  return patterns.some(p => (p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : name === p));
}

/** Which surface (if any) an object name belongs to. */
export function surfaceMaterialFor(name: string, surfaces: RoomSurfaces | undefined): MaterialOverride | null {
  if (!surfaces || !name) return null;
  for (const id of Object.keys(ROOM_SURFACE_TARGETS) as RoomSurfaceId[]) {
    const o = surfaces[id];
    if (o && Object.keys(o).length && matchesTarget(name, ROOM_SURFACE_TARGETS[id])) return o;
  }
  if (surfaces.accentStripeColor && matchesTarget(name, ACCENT_STRIPE_TARGETS)) {
    return { color: surfaces.accentStripeColor, emissive: surfaces.accentStripeColor };
  }
  return null;
}

/**
 * Merge room-surface materials into the explicit node overrides. Explicit
 * per-node material values win over the surface values. `keyedObjects` lists
 * (key, objectName) for every mesh that may be a surface.
 */
export function mergeSurfaceOverrides(
  explicit: Record<string, ExistingNodeOverride>,
  surfaces: RoomSurfaces | undefined,
  keyedObjects: Iterable<[string, string]>,
): Record<string, ExistingNodeOverride> {
  if (!surfaces) return explicit;
  const out: Record<string, ExistingNodeOverride> = { ...explicit };
  for (const [key, name] of keyedObjects) {
    const mat = surfaceMaterialFor(name, surfaces);
    if (!mat) continue;
    const prev = out[key];
    out[key] = { ...(prev ?? { targetKey: key }), materialOverride: { ...mat, ...(prev?.materialOverride ?? {}) } };
  }
  return out;
}

// ─── Lights ──────────────────────────────────────────────────────────────────

export const LIGHT_TYPE_LABELS: Record<LightType, string> = {
  point: "Point",
  spot: "Spot",
  directional: "Directional",
  hemisphere: "Hemisphere",
  ambient: "Ambient",
};

export function makeLightConfig(id: string, type: LightType, position: Vec3, index = 1): LightConfig {
  const base: LightConfig = { id, name: `${LIGHT_TYPE_LABELS[type]} Light ${index}`, type, enabled: true, color: "#ffffff", intensity: 1.5 };
  switch (type) {
    case "point":
      return { ...base, position, distance: 10, castShadow: false };
    case "spot":
      return { ...base, intensity: 3, position, target: [position[0], 0, position[2]], distance: 14, angle: Math.PI / 6, penumbra: 0.4, castShadow: true };
    case "directional":
      return { ...base, intensity: 1.2, position, target: [0, 0, 0], castShadow: true };
    case "hemisphere":
      return { ...base, intensity: 0.6, color: "#ffffff", groundColor: "#8090a0", position };
    case "ambient":
      return { ...base, intensity: 0.4 };
  }
}
