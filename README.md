# Forge Studio

**A visual scene editor for any live three.js / WebGL app.** Open your running
app inside Forge Studio, then move, restyle, relight and extend its 3D scene
without hand-writing three.js. Every change is saved as a small,
non-destructive **scene patch** that your app can load at runtime.

Runs in the browser and as a desktop app (Tauri, Windows / macOS / Linux).

[![License: MIT](https://img.shields.io/badge/license-MIT-cyan.svg)](LICENSE)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%9D%A4-ea4aaa.svg)](https://github.com/sponsors/JDamour)

## Features

- **Live editing:** select objects in the viewport or outliner and use move / rotate / scale gizmos with grid and surface snapping, plus undo / redo.
- **Import models:** `.glb` / `.gltf` (Draco), `.obj` and `.fbx`, auto-scaled with the pivot at the base. A procedural starter kit is included.
- **Materials & environment:** PBR overrides, HDRI / EXR lighting, fog, tone mapping and environment presets.
- **Lighting:** add and tune directional, spot, point, hemisphere and ambient lights.
- **Interactivity & waypoints:** turn any object into a clickable item (inspect, quiz, hazard, station…) and edit quick-travel waypoints.
- **Edit ↔ Playtest:** switch between the free editor camera and your app's own controls in the same viewport.
- **Patches & exports:** export as patch JSON, a portable `.zip` bundle, a full `.glb` scene, or generated TypeScript. Patches load into your app with `?patch=<id>`.
- **Zero-code attach:** edit a three.js app that doesn't include the SDK. On the web it goes through a local proxy; the desktop app injects the script natively.

## Quick start

```sh
npm install
npm run dev:all        # Studio on http://localhost:4780 + example app on :4781
```

Open http://localhost:4780 and enter `http://localhost:4781/` as the target.

Desktop app (needs Rust ≥ 1.90; see [docs/DESKTOP.md](docs/DESKTOP.md)):

```sh
npm run desktop:dev
```

## Connect your own app

```ts
import { registerStudioBridge } from "@forge-studio/sdk";

const stopStudio = registerStudioBridge({
  labId: "my-three-app",
  handles: { scene, camera, renderer },
});
```

Without `?studio=1` or `?patch=<id>` in the URL this is a no-op, so your app
behaves exactly as before. The editor runtime is only loaded when Forge Studio
frames the page.

No access to the app's code? Run `npm run attach -- http://localhost:5173`
and open the printed URL in the Studio, or switch on **Zero-code attach**.

## Repository layout

| Path | What |
|---|---|
| `packages/sdk` | `@forge-studio/sdk`: bridge, editor runtime, patch runner, loaders, exporters, attach script |
| `apps/studio` | The Studio UI (React + Vite) and its Tauri desktop shell (`src-tauri`) |
| `examples/vanilla-three` | A plain three.js app wired to the Studio |
| `docs/` | [Specification](docs/SPEC.md) and [desktop notes](docs/DESKTOP.md) |

## Development

```sh
npm run typecheck
npm test                                    # vitest
cd apps/studio/src-tauri && cargo test      # desktop shell
```

## Sponsor

If Forge Studio is useful to you, please consider
[sponsoring its development](https://github.com/sponsors/JDamour). ❤

## License

[MIT](LICENSE)
