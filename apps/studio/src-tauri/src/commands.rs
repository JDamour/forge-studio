//! Native commands behind apps/studio/src/lib/platform.ts (desktop build).
//!
//!   write_file    raw bytes body + `x-path` header (URI-encoded absolute path)
//!   list_patches  { root } → patches saved as <root>/<id>/manifest.json
//!
//! Mirrors the Vite dev API (apps/studio/dev-api.ts) so a patch written from the
//! desktop app and one written from `npm run dev` land in the same layout.

use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};

/// Same rule as the SDK manifest validator and the dev API.
pub fn is_safe_id(id: &str) -> bool {
    (1..=80).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Only absolute paths without `..` segments that name a file.
pub fn validate_target(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err(format!("refusing to write to a relative path: {}", path.display()));
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(format!("refusing to write to a path containing '..': {}", path.display()));
    }
    if path.file_name().is_none() {
        return Err(format!("path has no file name: {}", path.display()));
    }
    Ok(path.to_path_buf())
}

fn target_from_header(request: &Request<'_>) -> Result<PathBuf, String> {
    let raw = request
        .headers()
        .get("x-path")
        .ok_or("missing x-path header")?
        .to_str()
        .map_err(|_| "x-path header must be URI-encoded ASCII")?;
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .map_err(|_| "x-path is not valid UTF-8")?;
    validate_target(Path::new(decoded.as_ref()))
}

/// Write a file the user chose (save dialog) or a patch file under the project
/// folder they picked. Creates missing parent folders.
#[tauri::command]
pub async fn write_file(request: Request<'_>) -> Result<(), String> {
    let path = target_from_header(&request)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected a raw byte body".into());
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("could not create {}: {e}", parent.display()))?;
    }
    std::fs::write(&path, bytes).map_err(|e| format!("could not write {}: {e}", path.display()))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchSummary {
    pub id: String,
    pub name: String,
    pub target_lab_route: String,
    pub updated_at: String,
}

/// The fields the patch list needs, after the same structural checks the SDK's
/// validateManifest() makes on the top level. `dir` must equal the manifest id.
pub fn summarize_manifest(text: &str, dir: &str) -> Option<PatchSummary> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    if v.get("schemaVersion")?.as_u64()? != 1 {
        return None;
    }
    let field = |key: &str| v.get(key).and_then(|x| x.as_str()).filter(|s| !s.is_empty()).map(str::to_owned);
    let id = field("id")?;
    if id != dir || !is_safe_id(&id) {
        return None;
    }
    field("createdAt")?;
    let arrays_ok = ["customNodes", "waypoints", "assets"].iter().all(|k| v.get(*k).is_some_and(|x| x.is_array()));
    if !arrays_ok || !v.get("nodeOverrides").is_some_and(|x| x.is_object()) {
        return None;
    }
    Some(PatchSummary { id, name: field("name")?, target_lab_route: field("targetLabRoute")?, updated_at: field("updatedAt")? })
}

/// Newest first; unreadable or invalid entries are skipped.
pub fn scan_patches(root: &Path) -> Vec<PatchSummary> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out: Vec<PatchSummary> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let dir = e.file_name().to_string_lossy().into_owned();
            if !is_safe_id(&dir) {
                return None;
            }
            let text = std::fs::read_to_string(e.path().join("manifest.json")).ok()?;
            summarize_manifest(&text, &dir)
        })
        .collect();
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out
}

#[tauri::command]
pub async fn list_patches(root: String) -> Result<Vec<PatchSummary>, String> {
    let root = PathBuf::from(root);
    if !root.is_absolute() {
        return Err("root must be an absolute folder path".into());
    }
    Ok(scan_patches(&root))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(id: &str, updated: &str) -> String {
        serde_json::json!({
            "schemaVersion": 1, "id": id, "name": format!("Patch {id}"), "targetLabRoute": "/",
            "createdAt": "2026-01-01T00:00:00.000Z", "updatedAt": updated,
            "customNodes": [], "nodeOverrides": {}, "waypoints": [], "assets": []
        })
        .to_string()
    }

    #[test]
    fn safe_ids() {
        assert!(is_safe_id("patch_abc-123"));
        assert!(!is_safe_id(""));
        assert!(!is_safe_id("../evil"));
        assert!(!is_safe_id("a b"));
        assert!(!is_safe_id(&"x".repeat(81)));
    }

    #[test]
    fn target_paths() {
        let abs = std::env::temp_dir().join("forge-studio").join("out.json");
        assert!(validate_target(&abs).is_ok());
        assert!(validate_target(Path::new("relative/out.json")).is_err());
        assert!(validate_target(&std::env::temp_dir().join("a").join("..").join("b.json")).is_err());
    }

    #[test]
    fn summarizes_valid_manifests_only() {
        let s = summarize_manifest(&manifest("p1", "2026-02-01T00:00:00.000Z"), "p1").expect("valid");
        assert_eq!(s, PatchSummary { id: "p1".into(), name: "Patch p1".into(), target_lab_route: "/".into(), updated_at: "2026-02-01T00:00:00.000Z".into() });
        assert!(summarize_manifest(&manifest("p1", "x"), "other").is_none(), "id must match the folder");
        assert!(summarize_manifest(&manifest("p1", "x").replace("\"schemaVersion\":1", "\"schemaVersion\":2"), "p1").is_none());
        assert!(summarize_manifest(&manifest("p1", "x").replace("\"customNodes\":[]", "\"customNodes\":{}"), "p1").is_none());
        assert!(summarize_manifest("not json", "p1").is_none());
    }

    #[test]
    fn scans_newest_first_and_skips_junk() {
        let root = std::env::temp_dir().join(format!("forge-studio-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for (id, updated) in [("old", "2026-01-01T00:00:00.000Z"), ("new", "2026-03-01T00:00:00.000Z")] {
            std::fs::create_dir_all(root.join(id)).unwrap();
            std::fs::write(root.join(id).join("manifest.json"), manifest(id, updated)).unwrap();
        }
        std::fs::create_dir_all(root.join("broken")).unwrap();
        std::fs::write(root.join("broken").join("manifest.json"), "{").unwrap();
        std::fs::create_dir_all(root.join("bad name")).unwrap();
        let ids: Vec<_> = scan_patches(&root).into_iter().map(|p| p.id).collect();
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(ids, ["new", "old"]);
        assert!(scan_patches(&root).is_empty(), "missing root lists nothing");
    }
}
