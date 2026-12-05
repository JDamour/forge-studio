# Forge Studio

**A visual scene editor for any live three.js / WebGL app.** Open your running
app inside Forge Studio, then move, restyle, relight and extend its 3D scene
without hand-writing three.js. Every change is saved as a small,
non-destructive **scene patch** that your app can load at runtime.

Runs in the browser and as a desktop app (Tauri, Windows / macOS / Linux).

[![License: MIT](https://img.shields.io/badge/license-MIT-cyan.svg)](LICENSE)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%9D%A4-ea4aaa.svg)](https://github.com/sponsors/JDamour)
[![npm](https://img.shields.io/npm/v/forge-studio-sdk)](https://www.npmjs.com/package/forge-studio-sdk)
[![Release](https://img.shields.io/github/v/release/JDamour/forge-studio)](https://github.com/JDamour/forge-studio/releases/latest)

![Forge Studio demo: adding starter models to a lab bench, moving a flask with the gizmo, restyling its material, switching to the Dark Cyber environment and entering Playtest](docs/screenshots/demo.gif)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/environment.png" alt="Dark Cyber environment preset with neon lights, fog and the Env inspector"><br><sub><b>Environment presets</b>: lighting, sky, fog and tone mapping in one click</sub></td>
    <td width="50%"><img src="docs/screenshots/materials.png" alt="Editing the material of an object in a plain three.js gallery app"><br><sub><b>Any three.js app</b>: select its objects and edit PBR materials live</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/export.png" alt="Export dialog with patch JSON, ZIP bundle, GLB, save-to-project and TypeScript output"><br><sub><b>Export</b>: patch JSON, portable ZIP, full <code>.glb</code>, save into your project, or generated TypeScript</sub></td>
  </tr>
</table>

## Download

Grab an installer from the **[latest release](https://github.com/JDamour/forge-studio/releases/latest)**:

| Platform | File |
|---|---|
| Windows (x64) | `Forge-Studio_x.y.z_x64-setup.exe` or `…_x64_en-US.msi` |
| macOS, Apple Silicon | `Forge-Studio_x.y.z_aarch64.dmg` |
| macOS, Intel | `Forge-Studio_x.y.z_x64.dmg` |
| Linux (x86_64) | `.AppImage` (any distro), `.deb` (Debian / Ubuntu) or `.rpm` (Fedora / openSUSE) |

The builds are not code-signed yet, so the first launch shows a warning. On Windows, click **More info → Run anyway**.
On macOS, right-click the app → **Open** (or run `xattr -cr "/Applications/Forge Studio.app"`).
Each platform has a `SHA256SUMS-*.txt` file for checking downloads.

Releases are built by [`.github/workflows/release.yml`](.github/workflows/release.yml) whenever a `v*` tag is pushed.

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

```sh
npm install forge-studio-sdk three
```

```ts
import { registerStudioBridge } from "forge-studio-sdk";

const stopStudio = registerStudioBridge({
  labId: "my-three-app",
  handles: { scene, camera, renderer },
});
```

Without `?studio=1` or `?patch=<id>` in the URL this is a no-op, so your app
behaves exactly as before. The editor runtime is only loaded when Forge Studio
frames the page.

No access to the app's code? Run `npx forge-attach http://localhost:5173/`
and open the printed URL in the Studio, or switch on **Zero-code attach**.

## Repository layout

| Path | What |
|---|---|
| `packages/sdk` | `forge-studio-sdk`: bridge, editor runtime, patch runner, loaders, exporters, attach script |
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
