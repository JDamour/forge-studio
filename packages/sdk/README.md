# forge-studio-sdk

Connect any three.js app to [Forge Studio](https://github.com/JDamour/forge-studio), a visual scene editor for live three.js / WebGL apps. Open your running app inside the Studio, then move, restyle, relight and extend its scene. Every change is saved as a small, non-destructive **scene patch** that your app loads at runtime.

![Forge Studio demo](https://raw.githubusercontent.com/JDamour/forge-studio/main/docs/screenshots/demo.gif)

## Install

```sh
npm install forge-studio-sdk three
```

`three` (r160 or newer) is a peer dependency.

## Connect your app

```ts
import { registerStudioBridge } from "forge-studio-sdk";

const stopStudio = registerStudioBridge({
  labId: "my-three-app",
  handles: { scene, camera, renderer },
});
```

Then open your app in Forge Studio (web or desktop) by entering its URL in the target bar.

- **No-op in production:** without `?studio=1` or `?patch=<id>` in the page URL, `registerStudioBridge` does nothing and loads nothing extra.
- **Lazy runtime:** the editor runtime (gizmos, loaders, patch runner) is code-split and only loaded when the Studio frames the page.
- **Patches:** open your app with `?patch=<id>` to apply a saved patch without the editor.

`stopStudio()` disconnects the bridge.

## No access to the app's code?

The package ships a zero-code attach proxy:

```sh
npx forge-attach http://localhost:5173/
```

It injects the attach script into the running app and prints a URL to open in Forge Studio. The script finds the renderer through three.js's `__THREE_DEVTOOLS__` hook, so the app needs no changes. The desktop app does this natively, without a proxy.

The self-contained attach script is also available as `forge-studio-sdk/attach.js`.

## Subpath exports

Besides the main entry, each module is importable on its own, for example `forge-studio-sdk/manifest` (patch types and helpers), `forge-studio-sdk/exporters` or `forge-studio-sdk/environment-presets`.

## License

[MIT](https://github.com/JDamour/forge-studio/blob/main/LICENSE)
