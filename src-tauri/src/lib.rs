//! Backend for Zeru Thumbnails: file access the webview can't do on its own.
//!
//! The editor itself (layers, 3D skins, export rendering) runs in the frontend. Rust only
//! reads and writes files by real path, embeds images referenced by layouts, lists the skin
//! folder and passes on a layout given on the command line.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;

type CmdResult<T> = Result<T, String>;

fn err(path: &Path, e: impl std::fmt::Display) -> String {
    format!("{}: {e}", path.display())
}

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        _ => "application/octet-stream",
    }
}

fn data_url(path: &Path) -> CmdResult<String> {
    let bytes = fs::read(path).map_err(|e| err(path, e))?;
    Ok(format!("data:{};base64,{}", mime_for(path), STANDARD.encode(bytes)))
}

fn write_all(path: &Path, bytes: &[u8]) -> CmdResult<()> {
    if let Some(dir) = path.parent() {
        if !dir.as_os_str().is_empty() {
            fs::create_dir_all(dir).map_err(|e| err(dir, e))?;
        }
    }
    fs::write(path, bytes).map_err(|e| err(path, e))
}

/// Headers must be ASCII, so the frontend sends the path as hex-encoded UTF-8.
fn hex_decode(s: &str) -> CmdResult<String> {
    if s.len() % 2 != 0 {
        return Err("bad path header".into());
    }
    let bytes = (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16))
        .collect::<Result<Vec<u8>, _>>()
        .map_err(|_| "bad path header".to_string())?;
    String::from_utf8(bytes).map_err(|_| "path is not UTF-8".into())
}

#[tauri::command]
fn read_text(path: String) -> CmdResult<String> {
    let p = PathBuf::from(&path);
    fs::read_to_string(&p).map_err(|e| err(&p, e))
}

#[tauri::command]
fn read_data_url(path: String) -> CmdResult<String> {
    data_url(Path::new(&path))
}

#[tauri::command]
fn write_text(path: String, contents: String) -> CmdResult<()> {
    write_all(Path::new(&path), contents.as_bytes())
}

/// Binary write (PNG, JPG, PSD). The body is the raw bytes; the path is in the `x-path` header.
#[tauri::command]
fn write_binary(request: Request<'_>) -> CmdResult<()> {
    let header = request
        .headers()
        .get("x-path")
        .ok_or("missing x-path header")?
        .to_str()
        .map_err(|_| "bad path header")?;
    let path = PathBuf::from(hex_decode(header)?);
    match request.body() {
        InvokeBody::Raw(bytes) => write_all(&path, bytes),
        InvokeBody::Json(_) => Err("expected a binary body".into()),
    }
}

/// Reads a layout (.thumb.json or a .spec.json written by Claude) and embeds every asset that
/// is a file path, so the frontend always gets a self-contained layout. Relative paths are
/// resolved from the layout's own folder.
#[tauri::command]
fn load_layout(path: String) -> CmdResult<String> {
    let file = PathBuf::from(&path);
    let text = fs::read_to_string(&file).map_err(|e| err(&file, e))?;
    let mut layout: Value =
        serde_json::from_str(&text).map_err(|e| err(&file, format!("not valid JSON ({e})")))?;
    if !layout.get("layers").map(Value::is_array).unwrap_or(false) {
        return Err(err(&file, "not a thumbnail layout (no \"layers\" list)"));
    }
    let base = file.parent().map(Path::to_path_buf).unwrap_or_default();
    if let Some(assets) = layout.get_mut("assets").and_then(Value::as_object_mut) {
        for (key, value) in assets.iter_mut() {
            let Some(s) = value.as_str() else { continue };
            if s.starts_with("data:") {
                continue;
            }
            let p = Path::new(s);
            let p = if p.is_absolute() { p.to_path_buf() } else { base.join(p) };
            if !p.is_file() {
                return Err(format!("asset \"{key}\": file not found: {}", p.display()));
            }
            *value = Value::String(data_url(&p)?);
        }
    }
    serde_json::to_string(&layout).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct SkinEntry {
    name: String,
    path: String,
    data_url: String,
}

/// Every PNG in the skin folder, sorted by name.
#[tauri::command]
fn list_skins(dir: String) -> CmdResult<Vec<SkinEntry>> {
    let d = PathBuf::from(&dir);
    let mut out = Vec::new();
    for entry in fs::read_dir(&d).map_err(|e| err(&d, e))? {
        let p = entry.map_err(|e| err(&d, e))?.path();
        let is_png = p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("png"))
            .unwrap_or(false);
        if !p.is_file() || !is_png {
            continue;
        }
        out.push(SkinEntry {
            name: p.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
            path: p.to_string_lossy().into_owned(),
            data_url: data_url(&p)?,
        });
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

/// Default skin folder: <Videos>\Content\_assets\skins
#[tauri::command]
fn default_skins_dir(app: tauri::AppHandle) -> String {
    app.path()
        .video_dir()
        .map(|d| d.join("Content").join("_assets").join("skins"))
        .map(|d| d.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// A layout path passed on the command line: `zeru-thumbnail-editor.exe <file>`.
#[tauri::command]
fn initial_file() -> Option<String> {
    std::env::args()
        .skip(1)
        .find(|a| !a.starts_with('-') && Path::new(a).is_file())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            read_text,
            read_data_url,
            write_text,
            write_binary,
            load_layout,
            list_skins,
            default_skins_dir,
            initial_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_roundtrip() {
        let path = "C:\\Users\\My PC\\Vidéos\\a b.png";
        let hex: String = path.bytes().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex_decode(&hex).unwrap(), path);
        assert!(hex_decode("abc").is_err());
    }

    #[test]
    fn layout_assets_are_embedded() {
        let dir = std::env::temp_dir().join(format!("zte-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.png"), [137, 80, 78, 71]).unwrap();
        let spec = dir.join("t.spec.json");
        fs::write(
            &spec,
            r#"{"assets":{"bg":"a.png","x":"data:image/png;base64,AA=="},"layers":[{"type":"image","asset":"bg"}]}"#,
        )
        .unwrap();
        let out: Value = serde_json::from_str(&load_layout(spec.to_string_lossy().into()).unwrap()).unwrap();
        assert_eq!(out["assets"]["bg"], "data:image/png;base64,iVBORw==");
        assert_eq!(out["assets"]["x"], "data:image/png;base64,AA==");
        fs::write(&spec, r#"{"assets":{"bg":"missing.png"},"layers":[]}"#).unwrap();
        assert!(load_layout(spec.to_string_lossy().into()).is_err());
        fs::remove_dir_all(&dir).ok();
    }
}
