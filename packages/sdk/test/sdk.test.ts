import { describe, expect, it } from "vitest";
import { CommandHistory, createSnapshotCommand } from "../src/history";
import {
  collectReferencedAssetIds,
  createEmptyManifest,
  diffWaypoints,
  identityTransform,
  mergeWaypoints,
  parseManifestJson,
  serializeManifest,
  syncManifestAssets,
  validateManifest,
} from "../src/manifest";
import { readStudioUrlFlags } from "../src/bridge";
import { buildBundle, exportFileNames, generatePatchTypeScript, readPatchFile } from "../src/exporters";
import { computeNormalization } from "../src/model-loader";
import {
  applyEnvironmentPreset,
  defaultEnvironment,
  defaultLighting,
  ENVIRONMENT_PRESETS,
  makeLightConfig,
  mergeSurfaceOverrides,
  PRESET_LIGHT_PREFIX,
} from "../src/environment-presets";
import type { AssetRecord, ScenePatchManifest, WaypointPatch } from "../src/types";

const asset = (id: string, extra: Partial<AssetRecord> = {}): AssetRecord => ({
  id,
  name: id,
  fileName: `${id}.glb`,
  format: "glb",
  mimeType: "model/gltf-binary",
  byteSize: 10,
  category: "apparatus",
  tags: [],
  storage: "indexeddb",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...extra,
});

function sampleManifest(): ScenePatchManifest {
  const m = createEmptyManifest("/labs/lab-safety", "http://localhost:3001/labs/lab-safety", "Demo");
  m.customNodes.push({
    id: "custom_scope_01",
    name: "Microscope",
    assetId: "asset_scope",
    transform: identityTransform([0.5, 0.95, 0]),
    visible: true,
    locked: false,
    castShadow: true,
    receiveShadow: true,
    materialOverride: { color: "#ff0000", mapAssetId: "asset_tex" },
  });
  m.environment = {
    backgroundType: "hdri",
    backgroundColor: "#000000",
    hdriAssetId: "asset_hdri",
    useHdriAsBackground: true,
    environmentIntensity: 1,
    backgroundBlurriness: 0,
    fogEnabled: false,
    fogColor: "#000000",
    fogNear: 10,
    fogFar: 50,
    toneMapping: "ACESFilmic",
    toneMappingExposure: 1,
    showFloorGrid: true,
  };
  return m;
}

describe("manifest serialization & validation", () => {
  it("round-trips through JSON and validates", () => {
    const m = sampleManifest();
    const parsed = parseManifestJson(serializeManifest(m));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.manifest).toEqual(m);
  });

  it("rejects malformed manifests with readable errors", () => {
    const bad = validateManifest({ schemaVersion: 99, id: "../evil", customNodes: [{ id: 1, transform: { position: [0, 0] } }] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.join("\n")).toMatch(/schemaVersion/);
      expect(bad.errors.join("\n")).toMatch(/id may only contain/);
      expect(bad.errors.join("\n")).toMatch(/customNodes\[0\]\.transform\.position/);
    }
    expect(parseManifestJson("{not json").ok).toBe(false);
  });

  it("collects referenced assets and prunes unreferenced ones", () => {
    const m = sampleManifest();
    expect([...collectReferencedAssetIds(m)].sort()).toEqual(["asset_hdri", "asset_scope", "asset_tex"]);
    const synced = syncManifestAssets(m, [asset("asset_scope", { thumbnailDataUrl: "data:x" }), asset("asset_tex"), asset("asset_unused")]);
    expect(synced.assets.map(a => a.id).sort()).toEqual(["asset_scope", "asset_tex"]);
    expect(synced.assets[0].thumbnailDataUrl).toBeUndefined();
  });
});

describe("waypoint merge/diff", () => {
  const base: WaypointPatch[] = [
    { id: "a", label: "A", icon: "🚪", position: [0, 0, 5] },
    { id: "b", label: "B", icon: "⚗️", position: [0, 0, 1] },
  ];

  it("overrides, deletes and appends", () => {
    const merged = mergeWaypoints(base, [
      { id: "a", label: "Entrance", icon: "🚪", position: [1, 0, 5] },
      { id: "b", label: "B", icon: "", position: [0, 0, 0], deleted: true },
      { id: "c", label: "New", icon: "📍", position: [2, 0, 2] },
    ]);
    expect(merged.map(w => w.id)).toEqual(["a", "c"]);
    expect(merged[0].label).toBe("Entrance");
  });

  it("diff is the inverse of merge", () => {
    const edited: WaypointPatch[] = [{ ...base[0], position: [3, 0, 3] }, { id: "z", label: "Z", icon: "📍", position: [1, 0, 1] }];
    const patch = diffWaypoints(base, edited);
    expect(mergeWaypoints(base, patch)).toEqual(edited);
    expect(diffWaypoints(base, base)).toEqual([]);
  });
});

describe("command history", () => {
  it("undoes and redoes snapshot commands", async () => {
    let state = 0;
    const h = new CommandHistory();
    await h.run(createSnapshotCommand({ label: "set 1", before: 0, after: 1, apply: s => void (state = s) }));
    await h.run(createSnapshotCommand({ label: "set 2", before: 1, after: 2, apply: s => void (state = s) }));
    expect(state).toBe(2);
    expect(h.state.undoLabel).toBe("set 2");
    await h.undo();
    expect(state).toBe(1);
    await h.undo();
    expect(state).toBe(0);
    expect(h.state.canUndo).toBe(false);
    await h.redo();
    expect(state).toBe(1);
    // A new command clears the redo stack
    await h.run(createSnapshotCommand({ label: "set 5", before: 1, after: 5, apply: s => void (state = s) }));
    expect(h.state.canRedo).toBe(false);
  });

  it("merges rapid commands with the same mergeKey", async () => {
    let t = 1000;
    let state = 0;
    const h = new CommandHistory(100, 800, () => t);
    for (const v of [1, 2, 3]) {
      t += 100;
      await h.run(createSnapshotCommand({ label: "slide", before: v - 1, after: v, apply: s => void (state = s), mergeKey: "slider" }));
    }
    expect(h.state.size).toBe(1);
    await h.undo();
    expect(state).toBe(0);
    await h.redo();
    expect(state).toBe(3);
  });

  it("caps the stack at the configured limit", () => {
    const h = new CommandHistory(100);
    for (let i = 0; i < 130; i++) h.push(createSnapshotCommand({ label: `c${i}`, before: i, after: i + 1, apply: () => {} }));
    expect(h.state.size).toBe(100);
    expect(h.state.undoLabel).toBe("c129");
  });
});

describe("url flags", () => {
  it("is inert without studio/patch params", () => {
    expect(readStudioUrlFlags("")).toEqual({ studio: false, patchId: null });
    expect(readStudioUrlFlags("?studio=1")).toEqual({ studio: true, patchId: null });
    expect(readStudioUrlFlags("?patch=patch_abc")).toEqual({ studio: false, patchId: "patch_abc" });
  });
});

describe("environment presets & room surfaces", () => {
  it("merges surface materials under explicit node overrides", () => {
    const merged = mergeSurfaceOverrides(
      { "name:room-wall-north": { targetKey: "name:room-wall-north", materialOverride: { color: "#111111" } } },
      { walls: { color: "#abcdef", roughness: 0.3 }, accentStripeColor: "#ff00ff" },
      [
        ["name:room-wall-north", "room-wall-north"],
        ["name:room-wall-south", "room-wall-south"],
        ["name:accent-stripe-west", "accent-stripe-west"],
        ["name:sink", "sink"],
      ],
    );
    expect(merged["name:room-wall-north"].materialOverride).toEqual({ color: "#111111", roughness: 0.3 });
    expect(merged["name:room-wall-south"].materialOverride).toEqual({ color: "#abcdef", roughness: 0.3 });
    expect(merged["name:accent-stripe-west"].materialOverride).toEqual({ color: "#ff00ff", emissive: "#ff00ff" });
    expect(merged["name:sink"]).toBeUndefined();
  });

  it("applies presets and resets to the lab default while keeping user lights", () => {
    const userLight = makeLightConfig("light_user", "point", [0, 2, 0]);
    const applied = applyEnvironmentPreset("dark-cyber", { lighting: { ...defaultLighting(), lights: [userLight] } });
    expect(applied.environment?.preset).toBe("dark-cyber");
    expect(applied.lighting?.globalBrightness).toBeLessThan(1);
    expect(applied.lighting?.lights.filter(l => l.id.startsWith(PRESET_LIGHT_PREFIX))).toHaveLength(2);
    // switching preset replaces preset lights instead of accumulating them
    const switched = applyEnvironmentPreset("modern-clean", applied);
    expect(switched.lighting?.lights.map(l => l.id)).toEqual(["light_user"]);
    const reset = applyEnvironmentPreset("default", switched);
    expect(reset.environment).toBeUndefined();
    expect(reset.lighting?.lights).toEqual([userLight]);
    expect(applyEnvironmentPreset("default", { lighting: defaultLighting() }).lighting).toBeUndefined();
  });

  it("every preset is a complete, valid environment", () => {
    for (const p of ENVIRONMENT_PRESETS) {
      const m = createEmptyManifest("/labs/lab-safety");
      m.environment = { ...p.environment, preset: p.id };
      expect(validateManifest(m).ok, p.id).toBe(true);
      expect(Object.keys(p.environment).sort()).toEqual(Object.keys({ ...defaultEnvironment(), roomSurfaces: {} }).filter(k => k !== "preset").sort());
    }
  });
});

describe("model normalization", () => {
  it("moves the bottom-centre to the origin without scaling sane models", () => {
    const n = computeNormalization([-0.2, 0.5, 1], [0.4, 1.3, 1.6]);
    expect(n.autoScaled).toBe(false);
    expect(n.scale).toBe(1);
    expect(n.offset[0]).toBeCloseTo(-0.1);
    expect(n.offset[1]).toBeCloseTo(-0.5);
    expect(n.offset[2]).toBeCloseTo(-1.3);
  });

  it("auto-scales huge (cm/mm) models down to the target size", () => {
    const n = computeNormalization([-50, 0, -50], [50, 80, 50]);
    expect(n.autoScaled).toBe(true);
    expect(n.originalMaxDimension).toBe(100);
    expect(n.scale).toBeCloseTo(0.005);
    expect(100 * n.scale).toBeCloseTo(0.5);
    expect(n.offset).toEqual([0, 0, 0]);
  });

  it("survives empty / degenerate boxes", () => {
    const n = computeNormalization([0, 0, 0], [0, 0, 0]);
    expect(n).toEqual({ offset: [0, 0, 0], scale: 1, autoScaled: false, originalMaxDimension: 0 });
  });
});

describe("exporters", () => {
  const sample = () => {
    const m = createEmptyManifest("/labs/lab-safety");
    m.name = "Cyber Lab: v2!";
    m.customNodes.push({ id: "n1", name: "Crate", assetId: "asset_glb", transform: identityTransform([0, 0.95, 0]), visible: true, locked: false, castShadow: true, receiveShadow: true });
    m.customNodes.push({ id: "n2", name: "Scope", assetId: "starter:microscope", transform: identityTransform(), visible: true, locked: false, castShadow: true, receiveShadow: true });
    m.assets.push(asset("asset_glb"), { ...asset("starter:microscope"), format: "procedural", storage: "procedural" });
    return m;
  };

  it("names files from a slug of the patch name", () => {
    expect(exportFileNames(sample())).toEqual({
      json: "cyber-lab-v2.forge-studio-patch.json",
      zip: "cyber-lab-v2.forge-studio-bundle.zip",
      glb: "cyber-lab-v2.glb",
      ts: "apply-cyber-lab-v2.ts",
    });
  });

  it("round-trips a bundle with binary assets (procedural assets stay out)", async () => {
    const m = sample();
    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    const { bytes, missing } = await buildBundle(m, async id => (id === "asset_glb" ? payload : null));
    expect(missing).toEqual([]);
    const back = readPatchFile("x.zip", bytes);
    expect(back.manifest).toEqual(m);
    expect([...back.assets.keys()]).toEqual(["asset_glb"]);
    expect(Array.from(back.assets.get("asset_glb")!)).toEqual([1, 2, 3, 4, 5]);
  });

  it("imports plain JSON patches and rejects invalid ones", () => {
    const m = sample();
    expect(readPatchFile("p.json", new TextEncoder().encode(serializeManifest(m))).manifest.id).toBe(m.id);
    expect(() => readPatchFile("bad.json", new TextEncoder().encode('{"schemaVersion":99}'))).toThrow(/bad\.json/);
  });

  it("generates TypeScript that embeds the patch data and an applier", () => {
    const m = sample();
    m.customNodes[0].interactable = { enabled: true, interactableId: "custom-n1", label: "Crate", category: "hazard", hoverGlow: true, action: { type: "hazard", hazardId: "h", fixMessage: "ok", xpReward: 5 } };
    const code = generatePatchTypeScript(m);
    expect(code).toContain("export async function applyStudioPatch(");
    expect(code).toContain(`/studio-patches/${m.id}/assets`);
    expect(code).toContain('"asset_glb.glb"');
    expect(code).toContain('"interactableId": "custom-n1"');
    expect(code).toContain("import { normalizeModel, parseModel }");
    expect(code).not.toMatch(/\[object Object\]|: undefined|"undefined"/);
  });
});
