//! Files and folders the person picked to send to a client (deliveries). They
//! can be anywhere on this computer, so only ones picked in the system's own
//! dialog can be read, and only while they're as they were then: a file sealed
//! again after it changed would break the sealing. Each pick has an id of its
//! own, so picking a file again after it changed doesn't let an older upload
//! read the new one. The list is kept in `sends.json`, so an upload can carry
//! on after a restart. A folder is read as one zip (bundle.rs), its files
//! listed in `sends/<id>.json`.

use crate::{bundle, scan, store};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File, Metadata};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};

/// The most one read carries.
const MAX_READ: u64 = 64 * 1024 * 1024;
/// One change to sends.json at a time.
static LIST: Mutex<()> = Mutex::new(());
/// Folders being sent, so their lists aren't read again for every part.
static OPEN: LazyLock<Mutex<HashMap<PathBuf, Arc<bundle::Bundle>>>> = LazyLock::new(Default::default);

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Picked {
    /// This file as it was when it was picked.
    pub id: String,
    pub path: String,
    pub name: String,
    /// For a folder, its zip's.
    pub size: u64,
    /// Modified time, ms.
    pub mtime: u64,
    pub local: bool,
    /// How many files are in it, for a folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<usize>,
}

fn load(config_dir: &Path) -> Vec<Picked> {
    fs::read_to_string(config_dir.join("sends.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(config_dir: &Path, list: &[Picked]) -> Result<(), String> {
    fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
    store::write_private(&config_dir.join("sends.json"), &serde_json::to_vec(list).map_err(|e| e.to_string())?)
}

fn listing(config_dir: &Path, id: &str) -> PathBuf {
    config_dir.join("sends").join(format!("{id}.json"))
}

fn remember(config_dir: &Path, picked: Vec<Picked>) -> Result<Vec<Picked>, String> {
    let _one = LIST.lock().unwrap();
    let mut list = load(config_dir);
    list.retain(|l| !picked.iter().any(|p| p.id == l.id));
    list.extend(picked.iter().cloned());
    save(config_dir, &list)?;
    Ok(picked)
}

/// Remember the files that were picked, as they are now. Folders are left out.
pub fn pick(config_dir: &Path, paths: &[PathBuf]) -> Result<Vec<Picked>, String> {
    let mut picked = Vec::new();
    for p in paths {
        let meta = fs::metadata(p).map_err(|e| e.to_string())?;
        if !meta.is_file() {
            continue;
        }
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let path = p.to_string_lossy().into_owned();
        let (size, mtime) = (meta.len(), scan::mtime_ms(&meta));
        let id = format!("{:032x}", xxhash_rust::xxh3::xxh3_128(format!("{path}\n{size}\n{mtime}").as_bytes()));
        picked.push(Picked { id, path, name, size, mtime, local: !scan::online_only(&meta), files: None });
    }
    remember(config_dir, picked)
}

/// Remember the folders that were picked, with everything in them as it is now.
pub fn pick_folders(config_dir: &Path, paths: &[PathBuf]) -> Result<Vec<Picked>, String> {
    let mut picked = Vec::new();
    for p in paths {
        let (list, local) = bundle::list(p)?;
        let (id, name, files) = (list.id(), format!("{}.zip", list.name()), list.files());
        let file = listing(config_dir, &id);
        fs::create_dir_all(config_dir.join("sends")).map_err(|e| e.to_string())?;
        bundle::save(&file, &list)?;
        let size = if files == 0 { 0 } else { bundle::Bundle::new(list, file.with_extension("sums")).size };
        picked.push(Picked { id, path: p.to_string_lossy().into_owned(), name, size, mtime: 0, local, files: Some(files) });
    }
    remember(config_dir, picked)
}

pub fn forget(config_dir: &Path, ids: &[String]) -> Result<(), String> {
    let _one = LIST.lock().unwrap();
    let (gone, kept): (Vec<_>, Vec<_>) = load(config_dir).into_iter().partition(|l| ids.contains(&l.id));
    save(config_dir, &kept)?;
    for l in gone.iter().filter(|l| l.files.is_some()) {
        let file = listing(config_dir, &l.id);
        OPEN.lock().unwrap().remove(&file);
        let _ = fs::remove_file(file.with_extension("sums"));
        let _ = fs::remove_file(file);
    }
    Ok(())
}

fn folder(config_dir: &Path, picked: &Picked) -> Result<Arc<bundle::Bundle>, String> {
    let file = listing(config_dir, &picked.id);
    let mut open = OPEN.lock().unwrap();
    if let Some(b) = open.get(&file) {
        return Ok(b.clone());
    }
    let list = bundle::load(&file).filter(|l| l.id() == picked.id).ok_or("Choose this folder again to send it.")?;
    let b = Arc::new(bundle::Bundle::new(list, file.with_extension("sums")));
    open.insert(file, b.clone());
    Ok(b)
}

/// `length` bytes from `offset` of what was picked (fewer only at its end).
pub fn read(config_dir: &Path, id: &str, offset: u64, length: u64) -> Result<Vec<u8>, String> {
    let picked = {
        let _one = LIST.lock().unwrap();
        load(config_dir).into_iter().find(|l| l.id == id).ok_or("Choose this file again to send it.")?
    };
    if picked.files.is_some() {
        return folder(config_dir, &picked)?.read(offset, length.min(MAX_READ));
    }
    let same = |m: &Metadata| m.len() == picked.size && scan::mtime_ms(m) == picked.mtime;
    let changed = || format!("{} changed while it was being sent.", picked.name);
    let gone = |e: std::io::Error| if e.kind() == std::io::ErrorKind::NotFound { format!("{} isn't there any more.", picked.name) } else { e.to_string() };
    let mut f = File::open(&picked.path).map_err(gone)?;
    if !same(&f.metadata().map_err(gone)?) {
        return Err(changed());
    }
    let want = length.min(MAX_READ).min(picked.size.saturating_sub(offset));
    let mut bytes = vec![0u8; want as usize];
    f.seek(SeekFrom::Start(offset)).map_err(gone)?;
    f.read_exact(&mut bytes).map_err(gone)?;
    // Written to while we read? Then these bytes can't be trusted to be the file that was picked.
    if !same(&fs::metadata(&picked.path).map_err(gone)?) {
        return Err(changed());
    }
    Ok(bytes)
}
