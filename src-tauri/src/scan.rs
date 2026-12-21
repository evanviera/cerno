//! Finding the media in a review folder. Same extension lists as
//! src/lib/shots.ts. Skips cerno-data/ and anything hidden. Never opens a file:
//! sizes and dates come from the folder listing, and online-only (cloud
//! placeholder) files are marked so nothing reads them in the background.

use serde::Serialize;
use std::path::Path;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

pub const VIDEO_EXT: [&str; 7] = ["mov", "mp4", "m4v", "mxf", "avi", "mkv", "webm"];
pub const IMAGE_EXT: [&str; 12] = ["png", "jpg", "jpeg", "tif", "tiff", "psd", "heic", "webp", "bmp", "dpx", "tga", "exr"];
const MAX_FILES: usize = 50_000;
const MAX_DEPTH: usize = 12;

#[derive(Serialize, Debug, Clone)]
pub struct FileEntry {
    pub path: String,
    pub size: u64,
    pub mtime: u64,
    pub local: bool,
}

pub fn ext_of(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

pub fn is_media(path: &Path) -> bool {
    let e = ext_of(path);
    VIDEO_EXT.contains(&e.as_str()) || IMAGE_EXT.contains(&e.as_str())
}

#[cfg(target_os = "macos")]
pub fn online_only(meta: &std::fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    const SF_DATALESS: u32 = 0x4000_0000;
    meta.st_flags() & SF_DATALESS != 0
}

#[cfg(windows)]
pub fn online_only(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
    const OFFLINE: u32 = 0x0000_1000;
    meta.file_attributes() & (RECALL_ON_DATA_ACCESS | OFFLINE) != 0
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn online_only(_meta: &std::fs::Metadata) -> bool {
    false
}

pub fn mtime_ms(meta: &std::fs::Metadata) -> u64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Folder-relative path with `/` separators.
pub fn relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    Some(rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/"))
}

/// Folders editing apps fill with caches, previews, renders and auto-saves.
/// Their movies aren't anyone's work to review.
const APP_FOLDERS: [&str; 17] = [
    "adobe premiere pro auto-save",
    "adobe premiere pro video previews",
    "adobe premiere pro audio previews",
    "adobe premiere pro captured and generated",
    "adobe after effects auto-save",
    "media cache files",
    "media cache",
    "peak files",
    "avid mediafiles",
    "omfi mediafiles",
    "avid attic",
    "cacheclip",
    "optimizedmedia",
    "proxymedia",
    "render files",
    "transcoded media",
    "analysis files",
];

/// App libraries that are folders on disk (Final Cut, Photos, Lightroom...).
const PACKAGES: [&str; 7] = ["fcpbundle", "photoslibrary", "imovielibrary", "lrdata", "lrlibrary", "app", "tvlibrary"];

fn skipped(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    name.starts_with('.')
        || name == crate::store::DATA
        || name.starts_with("~$")
        || name == "Icon\r"
        || APP_FOLDERS.contains(&lower.as_str())
        || lower.rsplit_once('.').is_some_and(|(_, ext)| PACKAGES.contains(&ext))
}

pub fn scan(root: &Path) -> Vec<FileEntry> {
    let mut out = Vec::new();
    let walk = WalkDir::new(root).max_depth(MAX_DEPTH).follow_links(false).into_iter().filter_entry(|e| e.depth() == 0 || !skipped(&e.file_name().to_string_lossy()));
    for entry in walk.flatten() {
        if out.len() >= MAX_FILES {
            break;
        }
        if !entry.file_type().is_file() || !is_media(entry.path()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let Some(path) = relative(root, entry.path()) else { continue };
        out.push(FileEntry { path, size: meta.len(), mtime: mtime_ms(&meta), local: !online_only(&meta) });
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}
