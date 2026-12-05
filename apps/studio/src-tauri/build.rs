use std::{env, fs, path::PathBuf};

/// Embeds packages/sdk/dist/forge-attach.js (the zero-code attach bundle) so
/// the desktop shell can inject it into framed apps. `tauri dev` / `tauri build`
/// build it first (see beforeDevCommand / beforeBuildCommand); a bare
/// `cargo build` without it still compiles, with attach disabled.
fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let attach = manifest_dir.join("../../../packages/sdk/dist/forge-attach.js");
    println!("cargo:rerun-if-changed={}", attach.display());

    let script = fs::read_to_string(&attach).unwrap_or_else(|_| {
        println!(
            "cargo:warning=packages/sdk/dist/forge-attach.js not found: run `npm run build:attach -w @forge-studio/sdk`. Zero-code attach is disabled in this build."
        );
        "console.warn('[Forge Studio] this desktop build has no attach script: run `npm run build:attach -w @forge-studio/sdk` and rebuild.');".to_string()
    });
    let out = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("forge-attach.js");
    fs::write(out, script).expect("write embedded attach script");

    tauri_build::build();
}
