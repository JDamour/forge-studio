// No extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use tauri::{WebviewUrl, WebviewWindowBuilder};

/// Name the Studio gives its viewport <iframe> when zero-code attach is on
/// (ATTACH_FRAME_NAME in apps/studio/src/lib/platform.ts).
const ATTACH_FRAME_NAME: &str = "forge-attach";

/// packages/sdk/dist/forge-attach.js, embedded by build.rs.
const ATTACH_BUNDLE: &str = include_str!(concat!(env!("OUT_DIR"), "/forge-attach.js"));

/// Zero-code attach, desktop flavour (spec §2.1 "Mode B"): the web build needs
/// the dev-server proxy to inject the attach script; here the webview runs it
/// in every frame before the page's own scripts, so it can catch the app's
/// WebGLRenderer as it is created. It only activates inside the Studio's
/// viewport frame while attach is on, and only for `?studio=1` pages.
fn attach_init_script() -> String {
    format!(
        r#";(function () {{
  try {{
    if (window === window.top || window.name !== "{ATTACH_FRAME_NAME}") return;
    if (!/[?&]studio=1(&|$)/.test(window.location.search)) return;
  }} catch (e) {{
    return;
  }}
{ATTACH_BUNDLE}
}})();"#
    )
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![commands::write_file, commands::list_patches])
        .setup(|app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Forge Studio")
                .inner_size(1600.0, 960.0)
                .min_inner_size(1100.0, 680.0)
                .center()
                .initialization_script_for_all_frames(attach_init_script())
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Forge Studio");
}
