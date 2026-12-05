# ChemLab Scene Studio (Forge Studio) — Full Implementation Specification

> **Target Implementer:** Claude Opus  
> **Target Codebase:** `ChemLab Interactive` (`e:\_Simulation\ChemLab Interactive`) — Next.js `15.3.3` (App Router, Turbopack), React 19, TypeScript 5, Tailwind CSS 3.4, Radix UI, Three.js `0.184.0`, GSAP `3.15.0`  
> **Primary Reference Lab:** `http://localhost:3001/labs/lab-safety` (`app/labs/lab-safety/page.tsx` + `lib/lab-safety/scene.ts`)

---

## 1. Executive Summary & Product Goal

Build **ChemLab Scene Studio**, a Web3D customization application that opens live Three.js virtual labs (such as `http://localhost:3001/labs/lab-safety` or any ChemLab route/local Three.js web app) and lets authors customize them visually without hand-coding Three.js:

1. **Open any Lab URL** — select an installed ChemLab route or enter a local URL (`http://localhost:3001/labs/lab-safety`).
2. **Add & Place Custom 3D Models** — drag-and-drop `.glb`, `.gltf`, `.obj`, or `.fbx` apparatus (microscopes, burettes, centrifuges, custom Blender glassware, furniture) with interactive 3D Move/Rotate/Scale gizmos and surface snapping onto lab benches, shelves, or floors.
3. **Modify or Replace Existing Objects** — inspect the live `THREE.Scene` hierarchy, toggle visibility, tweak transforms/materials, or swap procedural meshes (e.g., a cylinder beaker) with custom high-detail `.glb` models.
4. **Customize Environment & Lighting** — switch environment presets, upload `.hdr`/`.exr` HDRIs, override room textures/colors (floor, walls, ceiling, benches, neon accents), adjust sun/ceiling/point lights, fog, shadows, and ACES tone mapping.
5. **Bind Interactivity & Waypoints** — turn any added 3D model into a clickable ChemLab `Interactable` (chemical bottle, tool, hazard, station, info plaque) and add/reposition Quick Travel waypoints.
6. **Switch Edit ↔ Playtest Live** — toggle between free-camera 3D editing (`OrbitControls` + `TransformControls`) and native first-person click-to-move playtesting inside the exact same viewport.
7. **Save, Re-Hydrate & Export** — persist non-destructive **Scene Patch Manifests** (`*.chemlab-patch.json`) + binary assets, auto-apply patches when opening the lab normally (`?patch=<id>`), and export as JSON patch, portable `.zip` bundle, full `.glb`, or copy-pasteable TypeScript code.

---

## 2. System Architecture

### 2.1 Execution Modes & Browser Security Reality

A browser cannot legally reach into a cross-origin `<iframe>`'s JavaScript heap (`THREE.Scene`) due to Same-Origin Policy (SOP). Therefore, the architecture defines **two clean, supported integration modes**:

| Mode | Scope | How It Works | Priority |
|---|---|---|---|
| **Mode A: Cooperative LabBridge (Same-Origin / SDK)** | All ChemLab Interactive routes (`/labs/lab-safety`, `/labs/neutralization`, `/labs/sulfuric-acid-titration`, `/labs/*`) and any external Three.js app that adds the 1-line `<script>` or `registerStudioBridge()` hook | Studio loads `<iframe src="{targetUrl}?studio=1">` and communicates via typed `window.postMessage` + `MessageChannel`. Full read/write access to `THREE.Scene`, `camera`, `renderer`, `interactables`, `controls`, and `waypoints`. | **MVP (Phases 1–6)** |
| **Mode B: Desktop Universal Wrapper (Optional Tauri / Electron)** | Arbitrary third-party Three.js web apps on `localhost` or remote URLs where you don't control source code | Desktop WebView injects a preload script that hooks `THREE.WebGLRenderer.prototype.render` (capturing `(scene, camera)` on the first frame) and exposes the exact same `LabBridge` protocol to the Studio UI. | **Phase 7 (Optional Desktop Extension)** |

> **Implementation Directive for Opus:** Implement **Mode A** completely inside the Next.js app under `app/studio/` and `lib/studio/`, and wire the lightweight `registerStudioBridge()` hook into `app/labs/lab-safety/page.tsx` and `lib/experiment-template/page.tsx` (with optional opt-in for other labs). Design `lib/studio/bridge.ts` with transport abstraction so Mode B (Tauri/Electron preload) can plug in later with zero UI changes.

### 2.2 High-Level Architecture Diagram

```mermaid
flowchart LR
  subgraph StudioUI["Studio Shell (/studio)"]
    TopBar["Toolbar: URL / Edit-Playtest / Gizmos / Undo / Export"]
    Outliner["Left: Scene Outliner & Asset Library"]
    Inspector["Right: Transform / Material / Interactivity / Env / Lights / Waypoints"]
    Store["Patch Store + Command History (Undo/Redo)"]
    IDB["IndexedDB (Assets & Patches) + Dev Disk API"]
  end

  subgraph Bridge["Typed LabBridge Protocol (MessageChannel / postMessage)"]
    Cmd["Commands: LOAD_ASSET, TRANSFORM, SET_ENV, SET_LIGHT, BIND_INTERACTABLE, SET_MODE"]
    Evt["Events: READY, SCENE_TREE, SELECTION_CHANGED, TRANSFORM_COMMITTED, STATS"]
  end

  subgraph LabFrame["Live Lab Runtime (iframe: /labs/lab-safety?studio=1)"]
    Scene["THREE.Scene + SceneHandles"]
    Controls["ClickToMoveControls (Playtest) ↔ OrbitControls + TransformControls (Edit)"]
    PatchRunner["Runtime Patch Runner (applies ScenePatchManifest)"]
    Loaders["GLTFLoader + DRACOLoader + OBJLoader + FBXLoader + RGBELoader"]
  end

  StudioUI <--> Bridge
  Bridge <--> LabFrame
  Store <--> IDB
  PatchRunner --> Scene
  PatchRunner --> Loaders
```

---

## 3. Core Data Models (`lib/studio/types.ts`)

All customizations are stored as a **non-destructive, serializable diff** (`ScenePatchManifest`) layered on top of the base lab scene.

```ts
export const PATCH_SCHEMA_VERSION = 1 as const;

export type Vec3 = [number, number, number];
export type Euler3 = [number, number, number]; // radians [x, y, z]

export interface TransformData {
  position: Vec3;
  rotation: Euler3;
  scale: Vec3;
}

export type AssetFormat = "glb" | "gltf" | "obj" | "fbx" | "hdr" | "exr" | "png" | "jpg" | "webp";

export interface AssetRecord {
  id: string;                 // e.g. "asset_<nanoid>"
  name: string;               // display name, e.g. "Centrifuge 5424"
  fileName: string;           // original filename
  format: AssetFormat;
  mimeType: string;
  byteSize: number;
  sha256?: string;
  category: "apparatus" | "furniture" | "chemical" | "hdri" | "texture" | "other";
  tags: string[];
  thumbnailDataUrl?: string;  // 256x256 WebGL offscreen preview
  storage: "indexeddb" | "url" | "public";
  url?: string;               // used when storage !== "indexeddb"
  createdAt: string;          // ISO-8601
}

export type InteractableCategory = "chem" | "tool" | "station" | "zone" | "hazard" | "object";

export type InteractionAction =
  | { type: "none" }
  | { type: "inspect"; title: string; description: string; formula?: string; hazardNote?: string }
  | { type: "chemical"; chemicalId: string; customChemical?: { name: string; formula: string; pH: number; concentration: number; color: string; hazards: string[] } }
  | { type: "hazard"; hazardId: string; fixMessage: string; xpReward: number }
  | { type: "station"; stationKind: "eyewash" | "extinguisher" | "spillkit" | "fume-hood" | "sink" | "custom"; message: string }
  | { type: "quiz"; question: string; options: { text: string; correct: boolean; explain: string }[] };

export interface InteractableBinding {
  enabled: boolean;
  interactableId: string;
  label: string;
  category: InteractableCategory;
  hoverGlow: boolean;
  walkDistance?: number; // default 1.5m
  action: InteractionAction;
}

export interface MaterialOverride {
  color?: string;             // hex "#ffffff"
  emissive?: string;          // hex "#000000"
  emissiveIntensity?: number; // 0..5
  roughness?: number;         // 0..1
  metalness?: number;         // 0..1
  opacity?: number;           // 0..1
  transparent?: boolean;
  wireframe?: boolean;
  mapAssetId?: string | null;
  normalMapAssetId?: string | null;
  roughnessMapAssetId?: string | null;
  uvRepeat?: [number, number];
}

export interface CustomApparatusNode {
  id: string;                 // unique instance id, e.g. "custom_microscope_01"
  name: string;               // shown in Outliner
  assetId: string;            // references AssetRecord.id
  parentPath?: string;        // optional target parent in scene, defaults to Scene root
  transform: TransformData;
  visible: boolean;
  locked: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  materialOverride?: MaterialOverride; // optional global tint/PBR override
  interactable?: InteractableBinding;
  metadata?: Record<string, string | number | boolean>;
}

export interface ExistingNodeOverride {
  targetKey: string;          // stable selector: "interactable:<id>" | "name:<meshName>" | "path:<0/2/1>"
  visible?: boolean;
  transform?: Partial<TransformData>;
  materialOverride?: MaterialOverride;
  replacedByCustomNodeId?: string; // hides base node & aligns replacement
  interactableOverride?: Partial<InteractableBinding>;
}

export type EnvironmentPresetId =
  | "default"
  | "modern-clean"
  | "dark-cyber"
  | "university-wood"
  | "industrial-plant"
  | "studio-minimal";

export interface EnvironmentPatch {
  preset?: EnvironmentPresetId;
  backgroundType: "color" | "hdri" | "gradient";
  backgroundColor: string;
  hdriAssetId?: string | null;
  useHdriAsBackground: boolean;
  environmentIntensity: number;    // 0..3
  backgroundBlurriness: number;    // 0..1
  fogEnabled: boolean;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  toneMapping: "ACESFilmic" | "Neutral" | "Reinhard" | "Linear";
  toneMappingExposure: number;     // 0.2..2.5
  showFloorGrid: boolean;
  roomSurfaces?: {
    floor?: MaterialOverride;
    walls?: MaterialOverride;
    ceiling?: MaterialOverride;
    benchTop?: MaterialOverride;
    benchEdge?: MaterialOverride;
    accentStripeColor?: string;
  };
}

export interface LightConfig {
  id: string;
  name: string;
  type: "ambient" | "hemisphere" | "directional" | "spot" | "point";
  enabled: boolean;
  color: string;
  groundColor?: string;       // hemisphere only
  intensity: number;
  position?: Vec3;
  target?: Vec3;              // directional / spot
  distance?: number;          // spot / point
  angle?: number;             // spot (radians)
  penumbra?: number;          // spot (0..1)
  castShadow?: boolean;
}

export interface LightingPatch {
  globalBrightness: number;   // multiplier 0.1..2.5
  shadowsEnabled: boolean;
  overrideBaseLights: boolean;
  lights: LightConfig[];      // custom or overridden lights
}

export interface WaypointPatch {
  id: string;
  label: string;
  icon: string;
  position: Vec3;
  lookAt?: Vec3;
  deleted?: boolean;          // if hiding a base waypoint
}

export interface ScenePatchManifest {
  schemaVersion: typeof PATCH_SCHEMA_VERSION;
  id: string;
  name: string;
  description?: string;
  targetLabRoute: string;     // e.g. "/labs/lab-safety"
  targetUrl?: string;         // e.g. "http://localhost:3001/labs/lab-safety"
  createdAt: string;
  updatedAt: string;
  environment?: EnvironmentPatch;
  lighting?: LightingPatch;
  customNodes: CustomApparatusNode[];
  nodeOverrides: Record<string, ExistingNodeOverride>;
  waypoints: WaypointPatch[];
  assets: AssetRecord[];      // manifest of referenced assets
}
```

---

## 4. LabBridge Runtime Protocol (`lib/studio/bridge.ts`)

### 4.1 Opt-In Hook Inside Target Labs

Every ChemLab page (starting with `app/labs/lab-safety/page.tsx` and `lib/experiment-template/page.tsx`) calls a single non-intrusive registration helper inside its existing Three.js `useEffect`:

```ts
// Inside app/labs/lab-safety/page.tsx (and experiment-template/page.tsx)
const studioCleanup = registerStudioBridge({
  labId: "lab-safety",
  handles,                     // SceneHandles from buildLabScene()
  controls,                    // ControlsHandle from createClickToMoveControls()
  getWaypoints: () => waypointsRef.current,
  setWaypoints: (next) => {
    waypointsRef.current = next;
    setWaypointsState(next);
  },
  onCustomInteract: (binding) => {
    // Handles inspect / quiz / hazard / chemical actions using existing toast/quiz/AI UI
  },
});
// Call studioCleanup() in useEffect teardown.
```

**Zero overhead when not in Studio:**
- If URL does **not** have `?studio=1` and does **not** have `?patch=<id>`, `registerStudioBridge()` immediately returns a no-op cleanup function.
- If URL has `?patch=<id>` (without `studio=1`), it runs `PatchRunner.applyPatchById(id)` silently in Playtest mode so students experience the customized lab directly at `http://localhost:3001/labs/lab-safety?patch=<id>`.
- If URL has `?studio=1`, it initializes the `StudioRuntimeController` inside the iframe and establishes a `MessageChannel` with `window.parent`.

### 4.2 Stable Node Indexing for Procedural Scenes

Because `lib/lab-safety/scene.ts` creates many unnamed procedural meshes (`new THREE.Mesh(...)`), `StudioRuntimeController` assigns deterministic keys on initialization:
1. First, any mesh referenced by `handles.interactables` is tagged with `userData.studioKey = "interactable:" + item.id` and `userData.studioLabel = item.label`.
2. Known room elements (`handles.floor`, walls, ceiling, benches, grid, lights) are tagged via semantic heuristics (or explicit `name` tags added in `lib/lab-safety/scene.ts` — **recommended**: add clean `.name` properties to floor, ceiling, walls, benches, fumeHood, lights in `lib/lab-safety/scene.ts` without altering visual output).
3. Remaining unnamed objects receive a deterministic structural path key `path:0/4/2`.

### 4.3 Typed Message Protocol

All messages share envelope `{ channel: "chemlab-studio-v1", id: string, type: string, payload: unknown }`:

| Direction | Message Type | Payload / Behavior |
|---|---|---|
| Lab → Studio | `STUDIO_READY` | `{ labId, threeVersion, capabilities, initialTree, baseWaypoints, stats }` |
| Studio → Lab | `SET_EDITOR_MODE` | `{ mode: "edit" \| "playtest" }` — toggles `OrbitControls` + `TransformControls` vs `ClickToMoveControls` |
| Studio → Lab | `SET_TRANSFORM_MODE` | `{ mode: "translate" \| "rotate" \| "scale", space: "world" \| "local", snapGrid: number \| null, surfaceSnap: boolean }` |
| Studio → Lab | `SELECT_NODE` | `{ nodeKey: string \| null }` — attaches `TransformControls` & selection box helper |
| Studio → Lab | `APPLY_PATCH` | `{ manifest: ScenePatchManifest, assetBlobs?: Record<string, ArrayBuffer> }` — full idempotent reconciliation |
| Studio → Lab | `ADD_CUSTOM_NODE` | `{ node: CustomApparatusNode, binary?: ArrayBuffer }` — loads model, normalizes, attaches gizmo |
| Studio → Lab | `UPDATE_NODE_TRANSFORM` | `{ nodeKey: string, transform: TransformData }` |
| Studio → Lab | `UPDATE_NODE_MATERIAL` | `{ nodeKey: string, material: MaterialOverride, textures?: Record<string, ArrayBuffer> }` |
| Studio → Lab | `UPDATE_NODE_VISIBILITY` | `{ nodeKey: string, visible: boolean }` |
| Studio → Lab | `REMOVE_CUSTOM_NODE` | `{ nodeId: string }` — removes from scene & `interactables`, disposes geometries/materials/textures |
| Studio → Lab | `UPDATE_ENVIRONMENT` | `{ env: EnvironmentPatch, hdriBuffer?: ArrayBuffer, surfaceTextures?: Record<string, ArrayBuffer> }` |
| Studio → Lab | `UPDATE_LIGHTING` | `{ lighting: LightingPatch }` |
| Studio → Lab | `UPDATE_WAYPOINTS` | `{ waypoints: WaypointPatch[] }` |
| Studio → Lab | `FOCUS_CAMERA` | `{ nodeKey?: string, waypointId?: string, preset?: "overview" \| "bench" \| "top" \| "front" }` |
| Studio → Lab | `EXPORT_GLB` | Requests `GLTFExporter.parseAsync(scene)` and streams binary back via transferable `ArrayBuffer` |
| Lab → Studio | `SELECTION_CHANGED` | `{ nodeKey: string \| null, transform?: TransformData, bounds?: { size: Vec3, center: Vec3 } }` |
| Lab → Studio | `TRANSFORM_COMMITTED` | `{ nodeKey: string, before: TransformData, after: TransformData }` (pushes to Undo stack) |
| Lab → Studio | `SCENE_TREE_UPDATED` | `{ nodes: SceneTreeNode[] }` |
| Lab → Studio | `PERFORMANCE_STATS` | `{ fps: number, drawCalls: number, triangles: number, geometries: number, textures: number }` (throttled 1 Hz) |

> **Critical Transfer Rule:** Binary model/HDRI/texture `ArrayBuffer`s are passed via `postMessage(msg, origin, [buffer])` (Transferable Objects) or fetched by object URL / dev API URL to avoid base64 serialization lag on 20–50 MB `.glb` files.

---

## 5. 3D Editing Engine & Model Pipeline (`lib/studio/runtime-controller.ts`)

### 5.1 Edit Mode vs. Playtest Mode Isolation

When `mode === "edit"`:
- Pause `ClickToMoveControls` input handling (do not walk on floor click; do not trigger lab mission interactions when clicking apparatus).
- Hide/dim lab HUD overlays inside the iframe (inject a `data-studio-edit="true"` attribute on `document.documentElement` so CSS hides the lab's own right/bottom sidebars during editing, giving a clean full-bleed 3D viewport inside the Studio).
- Activate `OrbitControls` (from `three/examples/jsm/controls/OrbitControls.js`) on a dedicated **Editor Camera** (`editorCamera`), keeping the lab's `handles.camera` untouched!
- Activate `TransformControls` (from `three/examples/jsm/controls/TransformControls.js`); disable `OrbitControls` while dragging a gizmo (`dragging-changed` event).
- Clicking any mesh in the viewport raycasts to select it (Shift+Click selects parent group; clicking empty space deselects).
- Hovering shows a subtle wireframe outline; selected object shows a `THREE.BoxHelper` (cyan `#22d3ee`).

When `mode === "playtest"`:
- Detach `TransformControls`, hide `BoxHelper` and light/waypoint gizmos, remove `data-studio-edit="true"`, switch renderer back to `handles.camera`, and re-enable `ClickToMoveControls`.
- All added custom apparatus, replaced meshes, environment changes, lighting overrides, and new waypoints remain **100% live and interactive** during playtest!

### 5.2 3D Model Import & Normalization Pipeline (`lib/studio/model-loader.ts`)

Supported formats:
- `.glb` / `.gltf` → `GLTFLoader` + `DRACOLoader` (decoder hosted in `public/draco/` or CDN fallback) + optional `MeshoptDecoder`.
- `.obj` → `OBJLoader` (optional `.mtl` via `MTLLoader`).
- `.fbx` → `FBXLoader`.

**Mandatory Normalization Steps on Import:**
1. Wrap loaded root in a clean `THREE.Group` (`userData.studioCustomNodeId = node.id`).
2. Compute bounding box (`new THREE.Box3().setFromObject(root)`):
   - Shift inner model so its bottom-center sits at `(0, 0, 0)` (pivot at base — essential for placing flasks/microscopes flush on a lab bench!).
   - **Unit Auto-Sanity Check:** If `maxDimension > 4.0` meters (e.g., exported in centimeters or millimeters from Blender/SketchUp), auto-normalize scale to fit ~`0.5m` and emit a non-blocking toast: *"Auto-scaled large model from 120m → 0.5m. Adjust in Transform panel."*
3. **ChemLab Material Cloning Rule (from `docs/EXPERIMENT-GUIDE.md`):**
   - Traverse every `THREE.Mesh` and clone its material (`mesh.material = Array.isArray(m) ? m.map(x => x.clone()) : m.clone()`). Never share materials across instances because ChemLab's hover-glow mutates `emissiveIntensity` per mesh.
4. Set `castShadow = node.castShadow` and `receiveShadow = node.receiveShadow` on all descendant meshes.
5. **Surface Snap Placement:** When dropping a model from the Asset Library onto the viewport (or pressing `G` to snap), raycast against lab benches, shelves, and floor, placing the model's base pivot flush at `hit.point` (`y = hit.point.y`).

### 5.3 Material & Surface Overrides

- **Custom Nodes:** Applying `MaterialOverride` updates PBR properties (`color`, `emissive`, `emissiveIntensity`, `roughness`, `metalness`, `opacity`, `transparent`, `wireframe`) and optional uploaded PBR maps (`map`, `normalMap`, `roughnessMap`) with `uvRepeat` (`RepeatWrapping`).
- **Room Surfaces (`environment.roomSurfaces`):**
  - Target the room's floor, walls, ceiling, bench top, bench edge, and neon stripes.
  - Because `lib/lab-safety/scene.ts` uses shared `MATS` objects (`MATS.floor`, `MATS.wall`, `MATS.bench`, etc.), clone those materials on first override and store originals in a `baseMaterialBackup: Map<string, THREE.Material>` so resetting to `"default"` restores the exact original lab appearance with zero reload.

### 5.4 Environment & Lighting Engine (`lib/studio/environment-engine.ts`)

- **HDRI / IBL:** Load `.hdr` (`RGBELoader`) or `.exr` (`EXRLoader`), generate PMREM cubemap via `THREE.PMREMGenerator`, assign to `scene.environment`, and optionally `scene.background` (with `scene.backgroundBlurriness` and `scene.environmentIntensity`). Properly dispose previous `PMREMGenerator` render targets on change.
- **5 Built-in Environment Presets** (instant one-click transformation):
  1. `modern-clean`: Bright clinical lab (`#dce6f2` bg, high-key white LED spots, pale epoxy floor, subtle cyan accents).
  2. `dark-cyber`: Deep slate/navy lab (`#0b1120` bg, dramatic rim lighting, glowing purple/cyan neon stripes, darker floor).
  3. `university-wood`: Warm academic lab (`#e8e0d5` bg, warm 3200K directional + hemisphere light, walnut wood bench top, beige walls).
  4. `industrial-plant`: Cool steel/concrete lab (`#9aa5b1` bg, higher metalness benches, stronger fog, overhead industrial cool spots).
  5. `studio-minimal`: Soft neutral cyclorama (`#f1f5f9` bg, grid off, clean three-point studio lighting for showcase renders).
- **Lighting Editor:**
  - Lists all discovered base lights + user-added lights.
  - Allows adding new `DirectionalLight`, `SpotLight`, `PointLight`, `HemisphereLight`, or `AmbientLight`.
  - In Edit Mode, displays clickable wireframe light helpers (`SpotLightHelper`, `PointLightHelper`, `DirectionalLightHelper`) that can be moved with `TransformControls`.
  - Properly syncs with `handles.setBrightness()` and `handles.setShadows()`.

---

## 6. Interactivity & Chemistry Binding

When a user adds a custom 3D model (e.g., `centrifuge.glb` or `sulfuric-acid-bottle.glb`) and enables **Interactivity** in the right inspector:

1. `PatchRunner` registers a live entry in `handles.interactables`:
   ```ts
   handles.interactables.push({
     id: binding.interactableId,
     label: binding.label,
     mesh: customGroup,
     category: binding.category,
     onClick: () => dispatchCustomAction(binding),
   });
   ```
2. In **Playtest Mode**:
   - Hovering over the custom model highlights it (emissive boost) and shows its `label` in the lab's hover tooltip.
   - Clicking it auto-walks the player to within `binding.walkDistance ?? 1.5` meters using `controls.walkTo()`, then executes `binding.action`:
     - `inspect`: Opens a clean glassmorphic inspection card (title, formula, description, hazard badge).
     - `chemical`: Arms the bottle in the lab's inventory / links to `lib/chemistry/engine.ts` (`CHEMICALS[chemicalId]` or dynamically registered custom chemical).
     - `hazard`: Marks the custom hazard resolved, hides/animates it out, awards XP toast & sound (`LabAudio.success()`).
     - `station`: Plays feedback audio & displays station status message.
     - `quiz`: Triggers an inline multiple-choice learning modal using the lab's existing quiz UX pattern.

---

## 7. Studio UI / UX Design (`app/studio/page.tsx`)

Follow a clean, dark-first precision 3D editor layout (similar to Blender / PlayCanvas / Spline) built with the repo's existing Tailwind + Radix UI + Lucide icons:

### 7.1 Layout Structure

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ TOP TOOLBAR (48px)                                                           │
│ [Forge Studio Logo] [Lab URL / Preset Picker ▾] [Reload]                         │
│ [Edit | Playtest]   [W Move][E Rot][R Scale] [Grid][Surface Snap]            │
│ [Undo][Redo]   [Save Patch] [Export ▾] [Theme]                               │
├──────────────────────┬─────────────────────────────────┬─────────────────────┤
│ LEFT PANEL (280px)   │ CENTER VIEWPORT (flex-1)        │ RIGHT INSPECTOR     │
│ [Outliner | Assets]  │                                 │ (320px, tabbed)     │
│                      │  ┌───────────────────────────┐  │ [Transform]         │
│ Search...            │  │  Live Lab Iframe Canvas   │  │ [Material]          │
│ ▼ Scene              │  │  (?studio=1)              │  │ [Interact]          │
│   ▸ Room & Surfaces  │  │                           │  │ [Environment]       │
│   ▸ Lighting (8)     │  │  [Floating Camera Pills]  │  │ [Lighting]          │
│   ▸ Interactables    │  │  [FPS / Draw Calls HUD]   │  │ [Waypoints]         │
│   ▼ Custom Apparatus │  └───────────────────────────┘  │                     │
│     • Microscope     │                                 │ (Context-sensitive  │
│     • Centrifuge     │  Drop .glb / .obj / .hdr here   │ controls + sliders │
│   ▸ Waypoints (9)    │                                 │  + color pickers)   │
└──────────────────────┴─────────────────────────────────┴─────────────────────┘
```

### 7.2 Key UX Polish Details

- **Drag-and-Drop Anywhere on Viewport:** Dropping a `.glb`/`.gltf`/`.obj`/`.fbx` directly onto the 3D canvas imports it into IndexedDB, generates a 256×256 thumbnail, and places it at the raycasted drop point on the bench/floor. Dropping a `.hdr`/`.exr` immediately applies it as the scene's IBL environment!
- **Built-In Starter Apparatus Kit (Procedural / Parametric Fallbacks):** Ship 8–10 zero-dependency procedural starter apparatus generators (e.g., Erlenmeyer Flask, Volumetric Burette + Stand, Microscope, Centrifuge, Bunsen Burner, Analytical Balance, Reagent Shelf, Chemical Barrel) so users can test adding apparatus immediately even before uploading external `.glb` files.
- **Keyboard Shortcuts (Edit Mode only, disabled when typing in inputs):**
  - `W` / `E` / `R` — Translate / Rotate / Scale
  - `X` — Toggle World / Local transform space
  - `F` — Focus camera on selected object
  - `G` — Snap selected object to surface below
  - `Delete` / `Backspace` — Delete selected custom object (or hide selected base object)
  - `Ctrl+D` — Duplicate selected custom object
  - `Ctrl+Z` / `Ctrl+Shift+Z` — Undo / Redo
  - `P` — Toggle Edit / Playtest mode
- **URL Loader:**
  - Quick dropdown with discovered ChemLab routes (`/labs/lab-safety`, `/labs/neutralization`, `/labs/sulfuric-acid-titration`, `/labs/periodic-table`).
  - Free-text URL bar accepting `http://localhost:3001/labs/lab-safety` (validates same-origin or shows clear diagnostic banner if target page doesn't respond to `STUDIO_READY` within 4 seconds, with a 1-click copyable SDK snippet for external Three.js apps).

---

## 8. Persistence, Undo/Redo & Export Pipeline

### 8.1 Storage Architecture (`lib/studio/storage.ts`)

1. **Client-Side IndexedDB (`chemlab-studio-v1`):**
   - Object store `patches`: keyed by `patch.id`, stores `ScenePatchManifest`.
   - Object store `assets`: keyed by `asset.id`, stores `{ record: AssetRecord, blob: Blob }`.
   - Allows completely offline, zero-backend customization of large `.glb` and `.hdr` files.
2. **Optional Dev-Mode Disk Sync API (`app/api/studio/patches/route.ts`):**
   - `GET /api/studio/patches` — lists saved JSON patches in `public/studio-patches/`.
   - `POST /api/studio/patches` — writes a patch JSON (and optional assets) to `public/studio-patches/<id>/` when `NODE_ENV === "development"`, enabling git-tracked lab customizations.

### 8.2 Command Pattern Undo/Redo (`lib/studio/history.ts`)

Every mutating action implements:
```ts
export interface StudioCommand {
  id: string;
  label: string;
  execute(): Promise<void> | void;
  undo(): Promise<void> | void;
}
```
Stack depth: **100 commands**. Commands cover: Add/Delete/Duplicate Node, Transform Commit, Material Edit, Visibility Toggle, Environment Update, Lighting Update, Waypoint Edit, Interactivity Binding.

### 8.3 Four Export Targets (`lib/studio/exporters.ts`)

1. **Export Patch JSON (`.chemlab-patch.json`)** — lightweight JSON diff (references assets by ID/URL).
2. **Export Portable Bundle (`.chemlab-bundle.zip`)** — uses `fflate` (tiny, zero-dep ZIP) to package `manifest.json` + `/assets/<id>.<ext>` binaries. Can be re-imported on any machine with one click.
3. **Export Full 3D Scene (`.glb`)** — invokes `GLTFExporter` inside the runtime iframe and downloads the complete customized lab as a single `.glb` (for Blender/Unity/web sharing).
4. **Export TypeScript Code (`apply-<patch>.ts`)** — generates clean, self-contained TypeScript code that loads the custom apparatus, applies environment/material overrides, and registers interactables directly inside `lib/<lab>/scene.ts` so Opus or a developer can permanently bake changes into the repo.

---

## 9. File Structure & Dependencies

### 9.1 New Dependencies to Add (`package.json`)

```json
{
  "dependencies": {
    "fflate": "^0.8.2"
  }
}
```
*(Everything else — `three`, `@types/three`, `lucide-react`, Radix UI primitives, `tailwindcss`, `clsx`, `vitest` — is already installed in `package.json`! Three.js `0.184.0` includes `OrbitControls`, `TransformControls`, `GLTFLoader`, `DRACOLoader`, `OBJLoader`, `FBXLoader`, `RGBELoader`, `EXRLoader`, and `GLTFExporter` under `three/examples/jsm/*`.)*

### 9.2 Proposed Directory Tree

```text
app/
├── studio/
│   └── page.tsx                       # Main Studio Shell (TopBar, Outliner, Viewport, Inspector)
├── api/
│   └── studio/
│       └── patches/
│           └── route.ts               # Dev-mode disk persistence (public/studio-patches/)
└── labs/
    └── lab-safety/
        └── page.tsx                   # Add 15-line registerStudioBridge() + ?patch= support

components/
└── studio/
    ├── studio-toolbar.tsx             # URL bar, Edit/Playtest toggle, Gizmos, Undo/Redo, Export
    ├── scene-outliner.tsx             # Searchable hierarchy tree with visibility/lock/delete
    ├── asset-library.tsx              # Uploader, starter apparatus kit, IndexedDB asset grid
    ├── inspector-panel.tsx            # Tabbed right inspector container
    ├── inspector-transform.tsx        # Position / Rotation (deg) / Scale + Snap controls
    ├── inspector-material.tsx         # Color, PBR sliders, texture pickers
    ├── inspector-interactivity.tsx    # Interactable binding + action editor
    ├── inspector-environment.tsx      # Presets, HDRI upload, fog, tone mapping, room surfaces
    ├── inspector-lighting.tsx         # Light list, add light, color/intensity/shadow controls
    ├── inspector-waypoints.tsx        # Waypoint list, add from camera, edit lookAt
    └── export-dialog.tsx              # JSON / ZIP / GLB / TypeScript Code export modal

lib/
└── studio/
    ├── types.ts                       # ScenePatchManifest & protocol TypeScript contracts
    ├── bridge.ts                      # Typed MessageChannel client (Studio) & host (Lab)
    ├── runtime-controller.ts          # In-iframe Three.js editor (Orbit/TransformControls, raycast)
    ├── patch-runner.ts                # Idempotent patch applier (runs in both Studio & ?patch=)
    ├── model-loader.ts                # GLB/GLTF/OBJ/FBX loader + Box3 normalization + cloning
    ├── starter-apparatus.ts           # Procedural starter lab apparatus library (8+ items)
    ├── environment-engine.ts          # Presets, HDRI PMREM, fog, room surface material overrides
    ├── storage.ts                     # IndexedDB wrapper for patches + binary assets
    ├── history.ts                     # Undo/Redo command manager
    ├── exporters.ts                   # JSON, ZIP (fflate), GLB bridge, and TS code generator
    └── studio.test.ts                 # Vitest unit tests (manifest, history, TS codegen, normalizer)
```

---

## 10. Phased Implementation Plan for Opus

Execute strictly in order. Run `npx tsc --noEmit` and `npm test` after every phase.

### Phase 1 — Contracts, Storage & LabBridge Foundation
- Create `lib/studio/types.ts`, `lib/studio/storage.ts`, `lib/studio/history.ts`, and `lib/studio/bridge.ts`.
- Add semantic `.name` tags (`"room-floor"`, `"room-ceiling"`, `"room-wall-north"`, `"lab-bench-top"`, `"floor-grid"`, etc.) to `lib/lab-safety/scene.ts` without changing visuals.
- Wire `registerStudioBridge()` into `app/labs/lab-safety/page.tsx` and `lib/experiment-template/page.tsx`.
- **Gate:** Loading `http://localhost:3001/labs/lab-safety` normally behaves 100% identically; loading with `?studio=1` logs handshake readiness.

### Phase 2 — In-Iframe 3D Runtime Controller & Edit/Playtest Switching
- Create `lib/studio/runtime-controller.ts` with `OrbitControls`, `TransformControls`, `BoxHelper`, raycast selection, surface snapping, and `Edit ↔ Playtest` mode switching.
- Build `app/studio/page.tsx` + `components/studio/studio-toolbar.tsx` + `components/studio/scene-outliner.tsx`.
- **Gate:** Opening `/studio`, loading `/labs/lab-safety`, switching to Edit Mode, selecting existing meshes in viewport or outliner, moving them with gizmos, and switching to Playtest Mode works smoothly with zero console errors.

### Phase 3 — Custom 3D Model Import & Starter Apparatus Kit
- Create `lib/studio/model-loader.ts` (`.glb`/`.gltf`/`.obj`/`.fbx` + `Box3` base-pivot normalization + per-mesh material cloning + offscreen thumbnail generator) and `lib/studio/starter-apparatus.ts`.
- Build `components/studio/asset-library.tsx`, `inspector-transform.tsx`, and `inspector-material.tsx`.
- Support drag-and-drop onto viewport with bench/floor surface snapping.
- **Gate:** Dragging a custom `.glb` or starter microscope onto the lab bench places it flush on the bench top, persists to IndexedDB, survives undo/redo, and can be recolored/retextured.

### Phase 4 — Environment, HDRI, Room Surfaces & Lighting Studio
- Create `lib/studio/environment-engine.ts` with 5 presets, HDRI (`RGBELoader` + `PMREMGenerator`), fog, tone mapping, room surface material overrides (with clean original backup/restore), and dynamic light management + helpers.
- Build `components/studio/inspector-environment.tsx` and `components/studio/inspector-lighting.tsx`.
- **Gate:** Switching between all 5 presets, uploading an `.hdr`, changing bench/floor color/roughness, adding a spotlight, and toggling shadows all update live at 60 FPS and revert cleanly on Undo.

### Phase 5 — Interactivity Binding, Waypoints & Standalone `?patch=` Runtime
- Create `lib/studio/patch-runner.ts` to reconcile any `ScenePatchManifest` both inside Studio and standalone when opening `/labs/lab-safety?patch=<id>`.
- Build `components/studio/inspector-interactivity.tsx` and `components/studio/inspector-waypoints.tsx`.
- Connect custom `InteractableBinding` actions (`inspect`, `chemical`, `hazard`, `station`, `quiz`) to `app/labs/lab-safety/page.tsx`.
- **Gate:** Adding a custom `.glb` apparatus, binding it as an `inspect` or `hazard` interactable, saving the patch, and opening `http://localhost:3001/labs/lab-safety?patch=<id>` directly in a new tab renders the customized environment + model and lets the user walk up and click it.

### Phase 6 — Exporters, Dev Disk API, Tests & Polish
- Create `lib/studio/exporters.ts`, `components/studio/export-dialog.tsx`, and `app/api/studio/patches/route.ts`.
- Add `lib/studio/studio.test.ts` covering manifest serialization/validation, command history undo/redo, model normalization math, and TypeScript code generation.
- Add a link/button on the main ChemLab dashboard (`components/site-header.tsx`) to open `/studio`.
- **Gate:**
  - `npx tsc --noEmit` → 0 errors.
  - `npm test` → all existing + new studio unit tests pass.
  - `npm run build` → production build succeeds.
  - Manual E2E verification across all 4 export formats (`.json`, `.zip`, `.glb`, `.ts`).

---

## 11. Critical Edge Cases & Guardrails for Opus

1. **WebGL Memory Leaks:** Always dispose `BufferGeometry`, `Material`, `Texture`, and `PMREMGenerator` targets when removing custom nodes, swapping HDRIs, or unmounting the iframe.
2. **Material Sharing Trap:** Never mutate shared `MATS` from `lib/lab-safety/scene.ts` without cloning first; never share materials between two custom apparatus instances (hover-glow mutates `emissiveIntensity`).
3. **Next.js SSR Safety:** All Three.js loaders, `IndexedDB`, `window.postMessage`, and `URL.createObjectURL` must live strictly inside `"use client"` modules or dynamic `useEffect` blocks.
4. **Iframe Resize & DPI:** Observe iframe container resize via `ResizeObserver` so `editorCamera.aspect` and `renderer.setSize()` stay crisp when collapsing/expanding Studio panels.
5. **External URL Fallback UX:** If the user enters a URL that is cross-origin or does not include `registerStudioBridge()`, display an actionable status panel explaining the browser Same-Origin boundary and offering a copyable 10-line bridge snippet (rather than failing silently).
6. **Zero Regression on Existing Labs:** Opening `/labs/lab-safety` without `?studio=1` or `?patch=` must have zero visual, behavioral, or performance changes.
