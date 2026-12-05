
/**
 * Environment & lighting engine (spec §5.3). Owned by the PatchRunner and
 * applied as part of every reconcile:
 *
 *   lighting    → global brightness (lab hook), shadows (lab hook), base-light
 *                 overrides / "override base lights", custom lights + helpers
 *   environment → background colour / gradient / HDRI (PMREM IBL), fog,
 *                 tone mapping & exposure, floor grid
 *
 * Room-surface materials are NOT handled here: they are merged into node
 * overrides (see environment-presets.mergeSurfaceOverrides) so they share the
 * runner's clone-and-revert material pipeline.
 *
 * Everything is reversible: the lab's baseline is captured at construction and
 * restored when the patch removes a section. Every texture, PMREM target,
 * helper and custom light is disposed when replaced.
 */

import * as THREE from "three";
import type { StudioSceneHandles } from "./bridge.js";
import { CUSTOM_LIGHT_ID, INTERNAL, PICK_KEY, markInternal } from "./scene-index.js";
import type { EnvironmentPatch, LightConfig, LightingPatch, ToneMappingId } from "./types.js";

const TONE_MAPPINGS: Record<ToneMappingId, THREE.ToneMapping> = {
  ACESFilmic: THREE.ACESFilmicToneMapping,
  Neutral: THREE.NeutralToneMapping,
  Reinhard: THREE.ReinhardToneMapping,
  Linear: THREE.LinearToneMapping,
};

export function toneMappingId(value: THREE.ToneMapping): ToneMappingId {
  return (Object.entries(TONE_MAPPINGS).find(([, v]) => v === value)?.[0] as ToneMappingId | undefined) ?? "ACESFilmic";
}

export interface EnvironmentEngineHost {
  handles: StudioSceneHandles;
  /** Base light by studio key (from the SceneIndex). */
  resolveKey: (key: string) => THREE.Object3D | undefined;
  loadAssetBlob: (assetId: string) => Promise<Blob | null>;
  log: (level: "info" | "warn" | "error", message: string) => void;
}

interface Baseline {
  background: THREE.Scene["background"];
  fog: THREE.Fog | THREE.FogExp2 | null;
  environment: THREE.Texture | null;
  environmentIntensity: number;
  backgroundBlurriness: number;
  backgroundIntensity: number;
  toneMapping: THREE.ToneMapping;
  exposure: number;
  shadowMap: boolean;
}

interface LightBackup {
  visible: boolean;
  intensity: number;
  color: THREE.Color;
  groundColor?: THREE.Color;
  position: THREE.Vector3;
  castShadow: boolean;
  distance?: number;
  angle?: number;
  penumbra?: number;
}

interface CustomLight {
  json: string;
  light: THREE.Light;
  target?: THREE.Object3D;
  helper?: THREE.Object3D & { update?: () => void; dispose?: () => void };
  proxy: THREE.Mesh;
}

interface HdriState {
  assetId: string;
  texture: THREE.Texture;
  target: THREE.WebGLRenderTarget;
}

function colorHex(c: THREE.Color) {
  return `#${c.getHexString()}`;
}

export class EnvironmentEngine {
  private baseline: Baseline;
  private envJson = "null";
  private envApplied = false;
  private gradient: THREE.CanvasTexture | null = null;
  private hdri: HdriState | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private hdriLoadToken = 0;

  private brightness: number | null = null;
  private shadows: boolean | null = null;
  private lightBackups = new Map<THREE.Light, LightBackup>();
  private customLights = new Map<string, CustomLight>();
  private proxyGroup: THREE.Group;
  private helpersVisible = false;
  private gridWasVisible = new Map<THREE.Object3D, boolean>();

  constructor(private host: EnvironmentEngineHost) {
    const { scene, renderer } = host.handles;
    this.baseline = {
      background: scene.background,
      fog: scene.fog ? (scene.fog as THREE.Fog).clone() : null,
      environment: scene.environment,
      environmentIntensity: scene.environmentIntensity ?? 1,
      backgroundBlurriness: scene.backgroundBlurriness ?? 0,
      backgroundIntensity: scene.backgroundIntensity ?? 1,
      toneMapping: renderer.toneMapping,
      exposure: renderer.toneMappingExposure,
      shadowMap: renderer.shadowMap.enabled,
    };
    this.proxyGroup = markInternal(new THREE.Group());
    this.proxyGroup.name = "studio-light-proxies";
    this.proxyGroup.visible = false;
    scene.add(this.proxyGroup);
  }

  /** Lab baseline expressed as an EnvironmentPatch (starting point for editing). */
  baseEnvironment(): EnvironmentPatch {
    const b = this.baseline;
    const bg = b.background as THREE.Color | null;
    const fog = b.fog as THREE.Fog | null;
    const bgHex = bg?.isColor ? colorHex(bg) : "#c8d2e0";
    return {
      preset: "default",
      backgroundType: "color",
      backgroundColor: bgHex,
      backgroundColor2: bgHex,
      hdriAssetId: null,
      useHdriAsBackground: true,
      environmentIntensity: b.environmentIntensity,
      backgroundBlurriness: b.backgroundBlurriness,
      fogEnabled: !!fog,
      fogColor: fog ? colorHex(fog.color) : bgHex,
      fogNear: fog?.near ?? 22,
      fogFar: fog?.far ?? 50,
      toneMapping: toneMappingId(b.toneMapping),
      toneMappingExposure: b.exposure,
      showFloorGrid: true,
    };
  }

  // ─── Lighting ──────────────────────────────────────────────────────────────

  /**
   * `brightnessCalled`: the lab brightness hook ran (it rewrites background/exposure,
   * so the environment must be re-applied). `shadowsChanged`: the lab shadow hook
   * re-flagged every mesh (callers re-assert per-node shadow flags).
   */
  applyLighting(lighting: LightingPatch | undefined): { brightnessCalled: boolean; shadowsChanged: boolean } {
    const { handles } = this.host;
    // 1) Restore every base light we touched last time (overrides are re-applied below).
    const restored = this.lightBackups.size > 0;
    this.lightBackups.forEach((b, light) => this.restoreLight(light, b));
    this.lightBackups.clear();

    // 2) Global brightness via the lab hook.
    const wantBrightness = lighting ? lighting.globalBrightness : null;
    let brightnessCalled = false;
    if (handles.setBrightness && (wantBrightness !== this.brightness || (restored && wantBrightness !== null))) {
      handles.setBrightness(wantBrightness ?? 1);
      brightnessCalled = true;
      this.brightness = wantBrightness;
      if (wantBrightness === null) this.restoreBaselineLook();
    }

    // 3) Base light overrides / override-all.
    if (lighting) {
      const explicit = new Map(lighting.lights.filter(l => l.id.startsWith("base:")).map(l => [l.id.slice(5), l]));
      const baseLights: THREE.Light[] = [];
      handles.scene.traverse(o => {
        const light = o as THREE.Light;
        if (light.isLight && !o.userData[CUSTOM_LIGHT_ID] && !o.userData[INTERNAL]) baseLights.push(light);
      });
      for (const light of baseLights) {
        const key = light.userData.studioKey as string | undefined;
        const config = key ? explicit.get(key) : undefined;
        if (config) {
          this.backupLight(light);
          this.configureLight(light, config, true);
        } else if (lighting.overrideBaseLights) {
          this.backupLight(light);
          light.visible = false;
        }
      }
    }

    // 4) Custom lights.
    const wanted = new Map((lighting?.lights ?? []).filter(l => !l.id.startsWith("base:")).map(l => [l.id, l]));
    for (const [id, state] of this.customLights) {
      if (!wanted.has(id)) {
        this.removeCustomLight(state);
        this.customLights.delete(id);
      }
    }
    for (const [id, config] of wanted) {
      const json = JSON.stringify(config);
      const existing = this.customLights.get(id);
      if (existing && existing.json === json) continue;
      if (existing && existing.light.userData.lightType === config.type) {
        existing.json = json;
        this.configureLight(existing.light, config, false);
        if (existing.target && config.target) existing.target.position.set(...config.target);
        this.styleProxy(existing, config);
        continue;
      }
      if (existing) this.removeCustomLight(existing);
      this.customLights.set(id, this.createCustomLight(config, json));
    }

    // 5) Shadows via the lab hook (it re-flags every mesh, so callers re-assert custom flags).
    const wantShadows = lighting ? lighting.shadowsEnabled : null;
    let shadowsChanged = false;
    if (wantShadows !== this.shadows) {
      const on = wantShadows ?? this.baseline.shadowMap;
      if (handles.setShadows) handles.setShadows(on);
      else handles.renderer.shadowMap.enabled = on;
      shadowsChanged = true;
      this.shadows = wantShadows;
    }
    return { brightnessCalled, shadowsChanged };
  }

  private backupLight(light: THREE.Light) {
    if (this.lightBackups.has(light)) return;
    const spot = light as THREE.SpotLight;
    const hemi = light as THREE.HemisphereLight;
    this.lightBackups.set(light, {
      visible: light.visible,
      intensity: light.intensity,
      color: light.color.clone(),
      groundColor: hemi.isHemisphereLight ? hemi.groundColor.clone() : undefined,
      position: light.position.clone(),
      castShadow: light.castShadow,
      distance: "distance" in spot ? spot.distance : undefined,
      angle: spot.isSpotLight ? spot.angle : undefined,
      penumbra: spot.isSpotLight ? spot.penumbra : undefined,
    });
  }

  private restoreLight(light: THREE.Light, b: LightBackup) {
    const spot = light as THREE.SpotLight;
    light.visible = b.visible;
    light.intensity = b.intensity;
    light.color.copy(b.color);
    if (b.groundColor) (light as THREE.HemisphereLight).groundColor.copy(b.groundColor);
    light.position.copy(b.position);
    light.castShadow = b.castShadow;
    if (b.distance !== undefined) spot.distance = b.distance;
    if (b.angle !== undefined) spot.angle = b.angle;
    if (b.penumbra !== undefined) spot.penumbra = b.penumbra;
  }

  private configureLight(light: THREE.Light, c: LightConfig, isBase: boolean) {
    const spot = light as THREE.SpotLight;
    light.visible = c.enabled;
    light.intensity = c.intensity;
    light.color.set(c.color);
    if (c.groundColor && (light as THREE.HemisphereLight).isHemisphereLight) (light as THREE.HemisphereLight).groundColor.set(c.groundColor);
    if (c.position && !(light as THREE.AmbientLight).isAmbientLight) light.position.set(...c.position);
    const shadow = (light as THREE.DirectionalLight).shadow as THREE.LightShadow | undefined;
    if (c.castShadow !== undefined && shadow) {
      light.castShadow = c.castShadow;
      if (!isBase && c.castShadow) shadow.mapSize.set(1024, 1024);
    }
    if (c.distance !== undefined && "distance" in spot) spot.distance = c.distance;
    if (spot.isSpotLight) {
      if (c.angle !== undefined) spot.angle = c.angle;
      if (c.penumbra !== undefined) spot.penumbra = c.penumbra;
    }
  }

  private createCustomLight(c: LightConfig, json: string): CustomLight {
    const { scene } = this.host.handles;
    let light: THREE.Light;
    let target: THREE.Object3D | undefined;
    let helper: CustomLight["helper"];
    switch (c.type) {
      case "point":
        light = new THREE.PointLight(c.color, c.intensity, c.distance ?? 10, 1.2);
        break;
      case "spot": {
        const s = new THREE.SpotLight(c.color, c.intensity, c.distance ?? 14, c.angle ?? Math.PI / 6, c.penumbra ?? 0.4, 1.2);
        target = s.target;
        light = s;
        break;
      }
      case "directional": {
        const d = new THREE.DirectionalLight(c.color, c.intensity);
        d.shadow.camera.left = d.shadow.camera.bottom = -10;
        d.shadow.camera.right = d.shadow.camera.top = 10;
        target = d.target;
        light = d;
        break;
      }
      case "hemisphere":
        light = new THREE.HemisphereLight(c.color, c.groundColor ?? "#8090a0", c.intensity);
        break;
      case "ambient":
      default:
        light = new THREE.AmbientLight(c.color, c.intensity);
    }
    light.name = c.name;
    light.userData[CUSTOM_LIGHT_ID] = c.id;
    light.userData.lightType = c.type;
    this.configureLight(light, c, false);
    scene.add(light);
    if (target) {
      target.position.set(...(c.target ?? [light.position.x, 0, light.position.z]));
      markInternal(target);
      scene.add(target);
    }
    if (light instanceof THREE.PointLight) helper = new THREE.PointLightHelper(light, 0.25);
    else if (light instanceof THREE.SpotLight) helper = new THREE.SpotLightHelper(light);
    else if (light instanceof THREE.DirectionalLight) helper = new THREE.DirectionalLightHelper(light, 0.6);
    else if (light instanceof THREE.HemisphereLight) helper = new THREE.HemisphereLightHelper(light, 0.4);
    if (helper) {
      markInternal(helper);
      helper.visible = this.helpersVisible;
      scene.add(helper);
    }
    const proxy = markInternal(
      new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12), new THREE.MeshBasicMaterial({ color: c.color, transparent: true, depthTest: false })),
    );
    proxy.renderOrder = 999;
    proxy.userData[PICK_KEY] = `light:${c.id}`;
    this.proxyGroup.add(proxy);
    const state: CustomLight = { json, light, target, helper, proxy };
    this.styleProxy(state, c);
    this.syncProxy(state);
    return state;
  }

  private styleProxy(state: CustomLight, c: LightConfig) {
    const mat = state.proxy.material as THREE.MeshBasicMaterial;
    mat.color.set(c.color);
    mat.opacity = c.enabled ? 0.95 : 0.3;
  }

  private syncProxy(state: CustomLight) {
    const { light, proxy } = state;
    if ((light as THREE.AmbientLight).isAmbientLight) proxy.position.set(0, 3.4, 0);
    else proxy.position.copy(light.position);
  }

  private removeCustomLight(state: CustomLight) {
    const { light, target, helper, proxy } = state;
    light.removeFromParent();
    target?.removeFromParent();
    if (helper) {
      helper.removeFromParent();
      helper.dispose?.();
    }
    light.dispose();
    proxy.removeFromParent();
    proxy.geometry.dispose();
    (proxy.material as THREE.Material).dispose();
  }

  customLightObject(id: string): THREE.Object3D | null {
    return this.customLights.get(id)?.light ?? null;
  }

  setHelpersVisible(visible: boolean) {
    this.helpersVisible = visible;
    this.proxyGroup.visible = visible;
    this.customLights.forEach(s => {
      if (s.helper) s.helper.visible = visible;
    });
  }

  /** Per-frame while editing: keep helpers/proxies glued to their (possibly dragged) light. */
  updateHelpers() {
    if (!this.helpersVisible) return;
    this.customLights.forEach(s => {
      this.syncProxy(s);
      s.helper?.update?.();
    });
  }

  // ─── Environment ───────────────────────────────────────────────────────────

  async applyEnvironment(env: EnvironmentPatch | undefined, force = false) {
    const json = JSON.stringify(env ?? null);
    if (!force && json === this.envJson) return;
    this.envJson = json;
    const { scene, renderer } = this.host.handles;

    if (!env) {
      if (this.envApplied) {
        this.restoreBaselineLook();
        this.setGridVisible(true);
        this.releaseGradient();
        this.releaseHdri();
        this.envApplied = false;
        // Lab brightness hook owns background/exposure when the brightness differs.
        if (this.brightness !== null && this.brightness !== 1) this.host.handles.setBrightness?.(this.brightness);
      }
      return;
    }
    this.envApplied = true;

    // Tone mapping (program cache keys include it, so materials recompile automatically).
    renderer.toneMapping = TONE_MAPPINGS[env.toneMapping] ?? THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = env.toneMappingExposure;

    // HDRI image-based lighting.
    let hdriTexture: THREE.Texture | null = null;
    if (env.hdriAssetId) hdriTexture = await this.ensureHdri(env.hdriAssetId);
    else this.releaseHdri();
    if (this.envJson !== json) return; // superseded while loading

    scene.environment = hdriTexture ? this.hdri!.target.texture : this.baseline.environment;
    scene.environmentIntensity = env.environmentIntensity;
    scene.backgroundBlurriness = env.backgroundBlurriness;

    // Background.
    if (env.backgroundType === "hdri" && hdriTexture && env.useHdriAsBackground) {
      scene.background = hdriTexture;
      this.releaseGradient();
    } else if (env.backgroundType === "gradient") {
      scene.background = this.makeGradient(env.backgroundColor, env.backgroundColor2 ?? env.backgroundColor);
    } else {
      scene.background = new THREE.Color(env.backgroundColor);
      this.releaseGradient();
    }

    // Fog.
    scene.fog = env.fogEnabled ? new THREE.Fog(env.fogColor, env.fogNear, Math.max(env.fogNear + 0.1, env.fogFar)) : null;

    this.setGridVisible(env.showFloorGrid);
  }

  private restoreBaselineLook() {
    const { scene, renderer } = this.host.handles;
    const b = this.baseline;
    scene.background = b.background;
    scene.fog = b.fog ? b.fog.clone() : null;
    scene.environment = b.environment;
    scene.environmentIntensity = b.environmentIntensity;
    scene.backgroundBlurriness = b.backgroundBlurriness;
    scene.backgroundIntensity = b.backgroundIntensity;
    renderer.toneMapping = b.toneMapping;
    renderer.toneMappingExposure = b.exposure;
  }

  private setGridVisible(visible: boolean) {
    this.host.handles.scene.traverse(o => {
      if (!o.name.startsWith("floor-grid")) return;
      if (!this.gridWasVisible.has(o)) this.gridWasVisible.set(o, o.visible);
      o.visible = visible ? this.gridWasVisible.get(o)! : false;
    });
  }

  private makeGradient(top: string, bottom: string): THREE.CanvasTexture {
    const key = `${top}|${bottom}`;
    if (this.gradient && this.gradient.userData.key === key) return this.gradient;
    this.releaseGradient();
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.key = key;
    this.gradient = tex;
    return tex;
  }

  private releaseGradient() {
    if (this.host.handles.scene.background === this.gradient) this.host.handles.scene.background = null;
    this.gradient?.dispose();
    this.gradient = null;
  }

  private async ensureHdri(assetId: string): Promise<THREE.Texture | null> {
    if (this.hdri?.assetId === assetId) return this.hdri.texture;
    const token = ++this.hdriLoadToken;
    try {
      const blob = await this.host.loadAssetBlob(assetId);
      if (!blob) throw new Error("HDRI asset not found");
      const buffer = await blob.arrayBuffer();
      const isExr = new Uint8Array(buffer, 0, 4).every((b, i) => b === [0x76, 0x2f, 0x31, 0x01][i]);
      let texture: THREE.DataTexture;
      if (isExr) {
        const { EXRLoader } = await import("three/examples/jsm/loaders/EXRLoader.js");
        const loader = new EXRLoader();
        const data = loader.parse(buffer);
        texture = new THREE.DataTexture(data.data as unknown as THREE.TypedArray, data.width, data.height, data.format, data.type);
        texture.colorSpace = THREE.LinearSRGBColorSpace;
        texture.flipY = false;
      } else {
        const { HDRLoader } = await import("three/examples/jsm/loaders/HDRLoader.js");
        const loader = new HDRLoader();
        const data = loader.parse(buffer);
        texture = new THREE.DataTexture(data.data as unknown as THREE.TypedArray, data.width, data.height, THREE.RGBAFormat, data.type);
        texture.colorSpace = THREE.LinearSRGBColorSpace;
        texture.flipY = true;
      }
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      texture.mapping = THREE.EquirectangularReflectionMapping;
      texture.needsUpdate = true;
      if (token !== this.hdriLoadToken) {
        texture.dispose();
        return this.hdri?.texture ?? null;
      }
      if (!this.pmrem) this.pmrem = new THREE.PMREMGenerator(this.host.handles.renderer);
      const target = this.pmrem.fromEquirectangular(texture);
      this.releaseHdri();
      this.hdri = { assetId, texture, target };
      return texture;
    } catch (error) {
      this.host.log("error", `HDRI failed to load: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  private releaseHdri() {
    if (!this.hdri) return;
    const { scene } = this.host.handles;
    if (scene.background === this.hdri.texture) scene.background = this.baseline.background;
    if (scene.environment === this.hdri.target.texture) scene.environment = this.baseline.environment;
    this.hdri.texture.dispose();
    this.hdri.target.dispose();
    this.hdri = null;
  }

  dispose() {
    this.applyLighting(undefined);
    this.envJson = "__disposed__";
    void this.applyEnvironment(undefined, true);
    this.customLights.forEach(s => this.removeCustomLight(s));
    this.customLights.clear();
    this.releaseGradient();
    this.releaseHdri();
    this.pmrem?.dispose();
    this.pmrem = null;
    this.proxyGroup.removeFromParent();
  }
}
