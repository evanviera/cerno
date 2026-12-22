//! Files on disk: this device's key and config (app config dir), and the
//! review folder's `cerno-data/`. The team's media is never written. In
//! `cerno-data/` this computer only ever appends to its own notes file (and to
//! client-link notes files it copies in), writes `project.json` once if there
//! is none, keeps `AGENTS.md` current, and writes proxies (proxy.rs).

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

pub const DATA: &str = "cerno-data";
/// Notes files bigger than this aren't read (a broken sync, not notes).
const MAX_NOTES_FILE: u64 = 64 * 1024 * 1024;

/// This device's signing key, made on first launch. Hex, 32 bytes.
pub fn device_secret(config_dir: &Path) -> Result<String, String> {
    let file = config_dir.join("device-key");
    if let Ok(s) = fs::read_to_string(&file) {
        let s = s.trim().to_string();
        if is_hex(&s, 64) {
            return Ok(s);
        }
    }
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
    write_private(&file, hex.as_bytes())?;
    Ok(hex)
}

/// The device's public key, hex (64). Its first 16 characters name its notes file.
pub fn public_key(secret_hex: &str) -> Result<String, String> {
    let mut bytes = [0u8; 32];
    for (i, b) in bytes.iter_mut().enumerate() {
        *b = u8::from_str_radix(secret_hex.get(i * 2..i * 2 + 2).ok_or("short key")?, 16).map_err(|e| e.to_string())?;
    }
    let public = ed25519_dalek::SigningKey::from_bytes(&bytes).verifying_key().to_bytes();
    Ok(public.iter().map(|b| format!("{b:02x}")).collect())
}

/// Write a file only this user can read (the key, and the config with the sign-in).
pub fn write_private(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = file.with_extension("tmp");
    {
        let mut opts = OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp).map_err(|e| e.to_string())?;
        f.write_all(bytes).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, file).map_err(|e| e.to_string())
}

/// Write a whole file through a temp file, so a reader (or the sync app) never sees half of it.
pub fn write_atomic(file: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let name = file.file_name().ok_or("no file name")?.to_string_lossy();
    let tmp = file.with_file_name(format!("{name}.part"));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, file).map_err(|e| e.to_string())
}

/// A relative path inside the folder: no `..`, no absolute paths, `/` separated.
pub fn safe_join(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if rel.is_empty() || rel.contains('\\') || p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("Not a path inside the folder: {rel}"));
    }
    Ok(root.join(p))
}

pub fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// A client link's id (lib/seal.ts shareId): 16 url-safe base64 characters.
pub fn is_share_id(s: &str) -> bool {
    s.len() == 16 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `cerno-data/notes/<device16>.jsonl` for this device.
pub fn own_notes(public: &str) -> String {
    format!("{DATA}/notes/{}.jsonl", &public[..16])
}

/// Files this computer may append to: its own notes, and client-link notes it copies in.
pub fn may_append(rel: &str, public: &str) -> bool {
    if rel == own_notes(public) {
        return true;
    }
    rel.strip_prefix(&format!("{DATA}/notes/client-"))
        .and_then(|r| r.strip_suffix(".jsonl"))
        .map(is_share_id)
        .unwrap_or(false)
}

pub fn append_lines(root: &Path, rel: &str, public: &str, lines: &[String]) -> Result<(), String> {
    if !may_append(rel, public) {
        return Err("Cerno only adds to this computer's own notes file.".into());
    }
    if lines.iter().any(|l| l.contains('\n') || l.contains('\r') || l.len() > 1024 * 1024) {
        return Err("A note is too big".into());
    }
    let path = safe_join(root, rel)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let mut f = OpenOptions::new().create(true).append(true).open(&path).map_err(|e| e.to_string())?;
    let mut text = String::new();
    for l in lines {
        text.push_str(l);
        text.push('\n');
    }
    f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    f.sync_data().map_err(|e| e.to_string())
}

/// Text files Cerno reads from the folder: anything small in cerno-data/.
pub fn read_text(root: &Path, rel: &str) -> Option<String> {
    if !rel.starts_with(&format!("{DATA}/")) {
        return None;
    }
    let path = safe_join(root, rel).ok()?;
    let meta = fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > 4 * 1024 * 1024 {
        return None;
    }
    fs::read_to_string(path).ok()
}

/// Only `project.json` (when there is none yet) and `AGENTS.md`.
pub fn write_text(root: &Path, rel: &str, text: &str) -> Result<(), String> {
    let path = safe_join(root, rel)?;
    if rel == format!("{DATA}/project.json") {
        if path.exists() {
            return Err("This folder already has a project.".into());
        }
        return write_atomic(&path, text.as_bytes());
    }
    if rel == format!("{DATA}/AGENTS.md") {
        if fs::read_to_string(&path).ok().as_deref() == Some(text) {
            return Ok(());
        }
        return write_atomic(&path, text.as_bytes());
    }
    Err("Cerno doesn't write that file.".into())
}

/// Every notes file in the folder: path and text.
pub fn read_notes(root: &Path) -> Vec<(String, String)> {
    let dir = root.join(DATA).join("notes");
    let Ok(entries) = fs::read_dir(dir) else { return vec![] };
    let mut out = Vec::new();
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".jsonl") || name.starts_with('.') {
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        // Teammates' notes are often online only here (Drive's streaming mode);
        // they're small, and reading one fetches it.
        if !meta.is_file() || meta.len() > MAX_NOTES_FILE {
            continue;
        }
        if let Ok(text) = fs::read_to_string(e.path()) {
            out.push((format!("{DATA}/notes/{name}"), text));
        }
    }
    out.sort();
    out
}

/// A proxy file's path: `cerno-data/media/<id>/<file>`, for known names only.
pub fn media_file(root: &Path, id: &str, file: &str) -> Option<PathBuf> {
    const FILES: [&str; 8] = ["review.mp4", "scrub.mp4", "audio.m4a", "wave.bin", "poster.jpg", "strip.jpg", "still.jpg", "meta.json"];
    (is_hex(id, 16) && FILES.contains(&file)).then(|| root.join(DATA).join("media").join(id).join(file))
}

/// A file name that's safe in any folder on any system.
pub fn clean_name(name: &str) -> String {
    let n: String = name.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '-' } else { c }).collect();
    let n = n.trim().trim_matches('.').to_string();
    if n.is_empty() {
        "Cerno".into()
    } else {
        n.chars().take(120).collect()
    }
}

/// Write a new file into `dir`, never over an existing one ("name 2.png").
pub fn write_new(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let name = clean_name(name);
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.clone(), String::new()),
    };
    for i in 1..1000 {
        let candidate = if i == 1 { dir.join(&name) } else { dir.join(format!("{stem} {i}{ext}")) };
        match OpenOptions::new().write(true).create_new(true).open(&candidate) {
            Ok(mut f) => {
                f.write_all(bytes).map_err(|e| e.to_string())?;
                return Ok(candidate);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Too many files with that name".into())
}

/// Bring online-only files down by reading them through, reporting bytes read
/// of the total. Only when the person asks (a movie can be gigabytes).
pub fn download(root: &Path, paths: &[String], mut progress: impl FnMut(u64, u64)) -> Result<(), String> {
    let files: Vec<PathBuf> = paths.iter().map(|p| safe_join(root, p)).collect::<Result<_, _>>()?;
    read_through(&files, |done, total| {
        progress(done, total);
        true
    })
    .map(|_| ())
}

/// Read files to their end, which makes a cloud drive download them. `progress`
/// says whether to go on; false if it said to stop.
pub fn read_through(files: &[PathBuf], mut progress: impl FnMut(u64, u64) -> bool) -> Result<bool, String> {
    use std::io::Read;
    let total: u64 = files.iter().filter_map(|f| fs::metadata(f).ok()).map(|m| m.len()).sum();
    let mut done = 0u64;
    let mut buf = vec![0u8; 8 * 1024 * 1024];
    if !progress(0, total) {
        return Ok(false);
    }
    for f in files {
        let mut file = fs::File::open(f).map_err(|e| format!("Couldn't download {}: {e}", f.display()))?;
        loop {
            let n = file.read(&mut buf).map_err(|e| format!("The download stopped: {e}"))?;
            if n == 0 {
                break;
            }
            done += n as u64;
            if !progress(done, total) {
                return Ok(false);
            }
        }
    }
    Ok(true)
}
