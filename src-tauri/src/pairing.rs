//! Forme pairing: Forme apps on one computer find each other through a small
//! folder in the system's app-data folder (`Forme/`, next to each app's own
//! data). Nothing in it leaves the computer. See docs/forme-pairing.md.
//!
//!   apps/<app>.json          each app's "here I am" card
//!   notes/<app>/<name>.json  notes another Forme app left for <app>
//!   files/<name>             pictures a note points to (a frame for a Limn card)

use std::fs;
use std::path::{Path, PathBuf};

/// Cards and notes are small; anything bigger isn't ours.
const MAX_CARD: u64 = 1024 * 1024;
const MAX_NOTE: u64 = 64 * 1024;
/// Read at most this many notes at a time.
const MAX_NOTES: usize = 50;

pub fn is_app_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_lowercase())
}

pub fn is_note_name(s: &str) -> bool {
    match s.strip_suffix(".json") {
        Some(stem) => !stem.is_empty() && stem.len() <= 80 && stem.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'),
        None => false,
    }
}

fn read_small(path: &Path, max: u64) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > max {
        return None;
    }
    fs::read_to_string(path).ok()
}

/// Another app's card, if that app has run on this computer.
pub fn read_card(dir: &Path, app: &str) -> Option<String> {
    if !is_app_name(app) {
        return None;
    }
    read_small(&dir.join("apps").join(format!("{app}.json")), MAX_CARD)
}

/// Write this app's own card (whole file, via a temp file so readers never see half).
pub fn write_card(dir: &Path, app: &str, text: &str) -> Result<(), String> {
    if !is_app_name(app) || text.len() as u64 > MAX_CARD {
        return Err("Not a card".into());
    }
    let apps = dir.join("apps");
    fs::create_dir_all(&apps).map_err(|e| e.to_string())?;
    let tmp = apps.join(format!(".{app}.json.tmp"));
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, apps.join(format!("{app}.json"))).map_err(|e| e.to_string())
}

fn notes_dir(dir: &Path, app: &str) -> PathBuf {
    dir.join("notes").join(app)
}

#[allow(dead_code)] // Cerno takes no notes yet; tests use it.
/// Notes left for `app`, oldest name first. Odd files are skipped, not read.
pub fn read_notes(dir: &Path, app: &str) -> Vec<(String, String)> {
    if !is_app_name(app) {
        return vec![];
    }
    let Ok(entries) = fs::read_dir(notes_dir(dir, app)) else { return vec![] };
    let mut names: Vec<String> = entries.filter_map(|e| e.ok()).filter_map(|e| e.file_name().into_string().ok()).filter(|n| is_note_name(n)).collect();
    names.sort();
    names.truncate(MAX_NOTES);
    names.into_iter().filter_map(|n| read_small(&notes_dir(dir, app).join(&n), MAX_NOTE).map(|t| (n, t))).collect()
}

#[allow(dead_code)]
/// Remove a note that has been handled.
pub fn note_done(dir: &Path, app: &str, name: &str) -> Result<(), String> {
    if !is_app_name(app) || !is_note_name(name) {
        return Err("Not a note".into());
    }
    match fs::remove_file(notes_dir(dir, app).join(name)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Leave a note for another Forme app. Never overwrites: each note gets its own name.
pub fn leave_note(dir: &Path, from: &str, app: &str, text: &str, now: u64) -> Result<String, String> {
    if !is_app_name(app) || !is_app_name(from) || app == from || text.len() as u64 > MAX_NOTE {
        return Err("Not a note".into());
    }
    serde_json::from_str::<serde_json::Value>(text).map_err(|_| "A note is JSON".to_string())?;
    let mut rand = [0u8; 4];
    getrandom::fill(&mut rand).map_err(|e| e.to_string())?;
    let name = format!("{now:013}-{from}-{}.json", rand.iter().map(|b| format!("{b:02x}")).collect::<String>());
    let notes = notes_dir(dir, app);
    fs::create_dir_all(&notes).map_err(|e| e.to_string())?;
    let tmp = notes.join(format!(".{name}.tmp"));
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, notes.join(&name)).map_err(|e| e.to_string())?;
    Ok(name)
}

/// Where pictures for notes go (`Forme/files/`).
pub fn files_dir(dir: &Path) -> PathBuf {
    dir.join("files")
}

/// Locus boards on this computer (from Locus's card): the only folders, besides
/// `files/`, that Cerno writes a frame into.
pub fn locus_board_paths(dir: &Path) -> Vec<PathBuf> {
    let Some(text) = read_card(dir, "locus") else { return vec![] };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return vec![] };
    v["boards"].as_array().map(|b| b.iter().filter_map(|x| x["path"].as_str().map(PathBuf::from)).collect()).unwrap_or_default()
}
