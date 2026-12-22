//! Content ids: the same for everyone with the file, whatever it's called or
//! wherever it is. 16 hex of xxh3 over the size, the first MiB and the last
//! MiB (a sequence: over the frame count and its first and last frames). Reads
//! at most 2 MiB per file, and never an online-only file. Files that differ
//! only in the middle share one until their full hashes say so (hash.rs).

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use xxhash_rust::xxh3::Xxh3;

const EDGE: u64 = 1024 * 1024;

fn feed_file(h: &mut Xxh3, path: &Path) -> Option<()> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || crate::scan::online_only(&meta) {
        return None;
    }
    let size = meta.len();
    h.update(&size.to_le_bytes());
    let mut f = File::open(path).ok()?;
    let mut buf = vec![0u8; EDGE.min(size) as usize];
    f.read_exact(&mut buf).ok()?;
    h.update(&buf);
    if size > EDGE {
        let tail = EDGE.min(size - EDGE);
        f.seek(SeekFrom::Start(size - tail)).ok()?;
        let mut buf = vec![0u8; tail as usize];
        f.read_exact(&mut buf).ok()?;
        h.update(&buf);
    }
    Some(())
}

/// The id of one item: a file, or a sequence's frames in order. "" if it can't be read here.
pub fn media_id(root: &Path, paths: &[String]) -> String {
    let mut h = Xxh3::new();
    let files: Vec<_> = paths.iter().filter_map(|p| crate::store::safe_join(root, p).ok()).collect();
    if files.is_empty() || files.len() != paths.len() {
        return String::new();
    }
    let ok = if files.len() == 1 {
        feed_file(&mut h, &files[0])
    } else {
        h.update(b"sequence");
        h.update(&(files.len() as u64).to_le_bytes());
        feed_file(&mut h, &files[0]).and_then(|_| feed_file(&mut h, files.last().unwrap()))
    };
    ok.map(|_| format!("{:016x}", h.digest())).unwrap_or_default()
}

/// Prepared items by where their source was and its size, from each
/// `media/<id>/meta.json`. A file that's online only here can't be read for its
/// id, but a teammate who has it may already have made its review copies.
pub fn copies_index(root: &Path) -> HashMap<String, String> {
    let mut out: HashMap<String, (String, u64)> = HashMap::new();
    // A file exported again over itself has two sets of copies with one path and size: the later ones are its own now.
    let mut put = |key: String, id: &str, made: u64| {
        if !matches!(out.get(&key), Some((_, m)) if *m >= made) {
            out.insert(key, (id.to_string(), made));
        }
    };
    let Ok(dirs) = std::fs::read_dir(root.join(crate::store::DATA).join("media")) else { return HashMap::new() };
    for d in dirs.flatten() {
        let id = d.file_name().to_string_lossy().into_owned();
        if !crate::store::is_hex(&id, 16) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(d.path().join("meta.json")) else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        if v["id"].as_str() != Some(id.as_str()) {
            continue;
        }
        let size = v["source"]["size"].as_u64().unwrap_or(0);
        let made = v["madeAt"].as_u64().unwrap_or(0);
        if let Some(path) = v["source"]["path"].as_str() {
            put(format!("{size}|{path}"), &id, made);
        }
        if let Some(name) = v["source"]["name"].as_str() {
            put(format!("{size}|*/{name}"), &id, made);
        }
    }
    out.into_iter().map(|(k, (id, _))| (k, id)).collect()
}

/// The id of copies made from a file at `path` with `size` bytes, if any: by
/// path, or else by name (the file was moved since).
pub fn from_copies(index: &HashMap<String, String>, path: &str, size: u64) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    index.get(&format!("{size}|{path}")).or_else(|| index.get(&format!("{size}|*/{name}"))).cloned().unwrap_or_default()
}
