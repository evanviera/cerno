//! Files the person picked to send to a client (deliveries). They can be
//! anywhere on this computer, so only ones picked in the system's own dialog
//! can be read, and only while they're as they were then: a file sealed again
//! after it changed would break the sealing. The list is kept in `sends.json`,
//! so an upload can carry on after a restart.

use crate::{scan, store};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, Metadata};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The most one read carries.
const MAX_READ: u64 = 64 * 1024 * 1024;
/// One change to sends.json at a time.
static LIST: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Picked {
    pub path: String,
    pub name: String,
    pub size: u64,
    /// Modified time, ms.
    pub mtime: u64,
    pub local: bool,
}

fn load(config_dir: &Path) -> Vec<Picked> {
    fs::read_to_string(config_dir.join("sends.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(config_dir: &Path, list: &[Picked]) -> Result<(), String> {
    fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
    store::write_private(&config_dir.join("sends.json"), &serde_json::to_vec(list).map_err(|e| e.to_string())?)
}

/// Remember what was picked, as it is now. Folders are left out.
pub fn pick(config_dir: &Path, paths: &[PathBuf]) -> Result<Vec<Picked>, String> {
    let mut picked = Vec::new();
    for p in paths {
        let meta = fs::metadata(p).map_err(|e| e.to_string())?;
        if !meta.is_file() {
            continue;
        }
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        picked.push(Picked { path: p.to_string_lossy().into_owned(), name, size: meta.len(), mtime: scan::mtime_ms(&meta), local: !scan::online_only(&meta) });
    }
    let _one = LIST.lock().unwrap();
    let mut list = load(config_dir);
    // The same file picked again after it changed: an upload of what it was stops at its next read.
    list.retain(|l| !picked.iter().any(|p| p.path == l.path));
    list.extend(picked.iter().cloned());
    save(config_dir, &list)?;
    Ok(picked)
}

pub fn forget(config_dir: &Path, paths: &[String]) -> Result<(), String> {
    let _one = LIST.lock().unwrap();
    let mut list = load(config_dir);
    list.retain(|l| !paths.contains(&l.path));
    save(config_dir, &list)
}

/// `length` bytes from `offset` of a picked file (fewer only at its end).
pub fn read(config_dir: &Path, path: &str, offset: u64, length: u64) -> Result<Vec<u8>, String> {
    let picked = {
        let _one = LIST.lock().unwrap();
        load(config_dir).into_iter().find(|l| l.path == path).ok_or("Choose this file again to send it.")?
    };
    let same = |m: &Metadata| m.len() == picked.size && scan::mtime_ms(m) == picked.mtime;
    let changed = || format!("{} changed while it was being sent.", picked.name);
    let gone = |e: std::io::Error| if e.kind() == std::io::ErrorKind::NotFound { format!("{} isn't there any more.", picked.name) } else { e.to_string() };
    let mut f = File::open(path).map_err(gone)?;
    if !same(&f.metadata().map_err(gone)?) {
        return Err(changed());
    }
    let want = length.min(MAX_READ).min(picked.size.saturating_sub(offset));
    let mut bytes = vec![0u8; want as usize];
    f.seek(SeekFrom::Start(offset)).map_err(gone)?;
    f.read_exact(&mut bytes).map_err(gone)?;
    // Written to while we read? Then these bytes can't be trusted to be the file that was picked.
    if !same(&fs::metadata(path).map_err(gone)?) {
        return Err(changed());
    }
    Ok(bytes)
}
