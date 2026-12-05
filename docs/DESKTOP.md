# Forge Studio — desktop app (Tauri)

The desktop app is the same Studio UI (`apps/studio`) inside a Tauri 2 shell
(`apps/studio/src-tauri`). It adds what a browser cannot do:

| | Web (`npm run dev`) | Desktop (`npm run desktop:dev`) |
|---|---|---|
| Export files | browser download | native **Save as…** dialog |
| Save patch to a project folder | Vite dev API (`/api/studio/patches`) | native folder picker + Rust `write_file` |
| List a project's patches | Vite dev API | Rust `list_patches` |
| Zero-code attach (apps without `@forge-studio/sdk`) | dev-server proxy on `:4790` | injected natively, no proxy |

## Run

```sh
npm run desktop:dev     # builds the attach script, starts Vite on :4780, opens the app
npm run desktop:build   # release build + installers in apps/studio/src-tauri/target/release/bundle
```

Needs Rust ≥ 1.90 (`rustup`), plus the WebView2 runtime on Windows (preinstalled on Windows 11).
`cd apps/studio/src-tauri && cargo test` runs the Rust unit tests.

## Zero-code attach on desktop (spec §2.1 "Mode B")

The shell registers `packages/sdk/dist/forge-attach.js` as a webview
initialization script for **all frames** (`src-tauri/src/main.rs`). It runs before
the framed page's own scripts, so it sees the app's `WebGLRenderer` being
created. It does nothing unless all of these hold:

- it runs in a sub-frame named `forge-attach`. The Studio names its viewport
  `<iframe>` that way only while **Zero-code attach** is switched on;
- the frame URL has `?studio=1`.

If the page calls `registerStudioBridge()` itself (it uses `@forge-studio/sdk`), the
attach script steps aside and the app's own bridge is used. That also applies to the
web proxy.

Limits: pages that forbid framing (`X-Frame-Options`, CSP `frame-ancestors`)
cannot be framed by the desktop app. The web proxy strips those headers, so use
`npm run dev` + attach for such pages.

The attach bundle is embedded at compile time by `build.rs`. After changing
`packages/sdk/src`, rebuild it (`npm run build:attach -w @forge-studio/sdk`, done
automatically by `desktop:dev` / `desktop:build`) before rebuilding the shell.

## Versions

`tauri` / `tauri-plugin-dialog` (Cargo.toml) and `@tauri-apps/api` /
`@tauri-apps/plugin-dialog` (apps/studio/package.json) must share major.minor.
They are pinned to tauri 2.12 + dialog 2.8, the newest pair that builds on
Rust 1.90–1.93. With Rust ≥ 1.94, move all four to tauri ~2.13 / dialog ~2.9.
