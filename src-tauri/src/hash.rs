//! Full-file hashes, to be sure of content ids. An id covers a file's size and
//! its two ends (ids.rs), so two files that differ only in the middle get the
//! same one: a sequence with a few frames rendered again, or an export of the
//! same length over the last one. The computer that makes review copies hashes
//! all of the source into meta.json (`source.hash`). Any other file with that
//! id is read through once, quietly, when there's nothing to make; if it isn't
//! the same, it gets an id of its own (`split_id`), which every computer works
//! out the same way. Hashes are remembered on this computer by path, size and
//! date, so a file is read once. Online-only files are never read.

use crate::ids;
use crate::proxy::{dir_of, now_ms};
use crate::store;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use xxhash_rust::xxh3::{xxh3_64, Xxh3};

/// Sources up to this size are hashed as their copies are made, while the
/// disk still has them in memory; bigger ones when another file needs it.
pub const INLINE: u64 = 8 * 1024 * 1024 * 1024;
/// Sync apps round dates to the second.
const SAME_DATE_MS: u64 = 2000;
const MAX_KNOWN: usize = 20_000;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stat {
    pub size: u64,
    pub mtime: u64,
}

/// An item's size (all its frames) and newest date, or None if any of it is missing or online only.
pub fn stat(files: &[PathBuf]) -> Option<Stat> {
    let mut out = Stat { size: 0, mtime: 0 };
    for f in files {
        let m = fs::metadata(f).ok()?;
        if !m.is_file() || crate::scan::online_only(&m) {
            return None;
        }
        out.size += m.len();
        out.mtime = out.mtime.max(crate::scan::mtime_ms(&m));
    }
    (!files.is_empty()).then_some(out)
}

/// 32 hex of xxh3-128 over every byte (each frame's size, then its bytes, for a
/// sequence). `go` hears about each piece read and can stop it.
pub fn full(files: &[PathBuf], go: &mut dyn FnMut(usize) -> bool) -> Option<String> {
    let mut h = Xxh3::new();
    let mut buf = vec![0u8; 4 * 1024 * 1024];
    for f in files {
        let m = fs::metadata(f).ok()?;
        if crate::scan::online_only(&m) {
            return None;
        }
        if files.len() > 1 {
            h.update(&m.len().to_le_bytes());
        }
        let mut file = File::open(f).ok()?;
        loop {
            let n = file.read(&mut buf).ok()?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            if !go(n) {
                return None;
            }
        }
    }
    Some(format!("{:032x}", h.digest128()))
}

/// The id of a file that shares `quick` with another but isn't the same.
pub fn split_id(quick: &str, full: &str) -> String {
    format!("{:016x}", xxh3_64(format!("cerno-split:{quick}:{full}").as_bytes()))
}

/// The hashes this computer has worked out, kept in its config folder.
#[derive(Default)]
pub struct Known {
    file: PathBuf,
    map: Mutex<HashMap<String, Seen>>,
}

#[derive(Serialize, Deserialize, Clone)]
struct Seen {
    hash: String,
    at: u64,
}

fn key(files: &[PathBuf], s: Stat) -> String {
    format!("{}|{}|{}|{}", files[0].display(), files.len(), s.size, s.mtime)
}

impl Known {
    pub fn load(file: PathBuf) -> Known {
        let map = fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        Known { file, map: Mutex::new(map) }
    }

    pub fn get(&self, files: &[PathBuf]) -> Option<String> {
        let s = stat(files)?;
        self.map.lock().unwrap().get(&key(files, s)).map(|x| x.hash.clone())
    }

    pub fn put(&self, files: &[PathBuf], s: Stat, hash: &str) {
        let mut map = self.map.lock().unwrap();
        map.insert(key(files, s), Seen { hash: hash.to_string(), at: now_ms() });
        if map.len() > MAX_KNOWN {
            let mut ages: Vec<u64> = map.values().map(|x| x.at).collect();
            ages.sort_unstable();
            let cut = ages[ages.len() / 10];
            map.retain(|_, x| x.at > cut);
        }
        if let Ok(text) = serde_json::to_string(&*map) {
            let _ = store::write_atomic(&self.file, text.as_bytes());
        }
    }
}

/// What meta.json says its copies were made from.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Source {
    pub path: String,
    pub size: u64,
    pub mtime: Option<u64>,
    pub hash: Option<String>,
    pub made: u64,
}

pub fn source_of(root: &Path, id: &str) -> Option<Source> {
    let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir_of(root, id).join("meta.json")).ok()?).ok()?;
    let s = &v["source"];
    Some(Source { path: s["path"].as_str().unwrap_or_default().into(), size: s["size"].as_u64().unwrap_or(0), mtime: s["mtime"].as_u64(), hash: s["hash"].as_str().map(str::to_string), made: v["madeAt"].as_u64().unwrap_or(0) })
}

/// Whether the item at `path` is the very file the copies were made from. Copies
/// from before 0.4 don't say its date: then a file no newer than they are.
pub fn is_source(src: &Source, path: &str, s: Stat) -> bool {
    src.path == path
        && src.size == s.size
        && match src.mtime {
            Some(m) => m.abs_diff(s.mtime) < SAME_DATE_MS,
            None => s.mtime <= src.made,
        }
}

fn files(root: &Path, paths: &[String]) -> Option<Vec<PathBuf>> {
    paths.iter().map(|p| store::safe_join(root, p).ok()).collect()
}

/// The id to use for an item whose quick id is `quick`, from what this computer
/// already knows: its own if its full hash isn't the one its copies were made from.
pub fn settle(root: &Path, paths: &[String], quick: String, known: &Known) -> String {
    let own = files(root, paths).and_then(|f| known.get(&f));
    let Some(own) = own else { return quick };
    match source_of(root, &quick).and_then(|s| s.hash) {
        Some(theirs) if theirs != own => split_id(&quick, &own),
        _ => quick,
    }
}

/// An item to check: its files and its quick id.
#[derive(Deserialize, Clone, Debug)]
pub struct Ask {
    pub paths: Vec<String>,
    pub id: String,
}

/// Read an item through and compare it with what its copies were made from.
/// True: it isn't the same file, so its id changes. `go` can pause or stop it.
pub fn check(root: &Path, ask: &Ask, known: &Known, device: &str, name: &str, go: &mut dyn FnMut(usize) -> bool) -> bool {
    let Some(mine) = files(root, &ask.paths) else { return false };
    let (Some(now), Some(src)) = (stat(&mine), source_of(root, &ask.id)) else { return false };
    if is_source(&src, &ask.paths[0], now) {
        return false;
    }
    let theirs = match &src.hash {
        Some(h) => h.clone(),
        // Copies made before hashes were kept: the file they were made from may still be here.
        None => {
            let Some(orig) = original(root, &src, ask) else { return false };
            let Some(s) = stat(&orig) else { return false };
            let Some(h) = known.get(&orig).or_else(|| full(&orig, go)) else { return false };
            if stat(&orig) != Some(s) || !matches!(crate::upgrade::add_hash(root, &ask.id, &h, device, name), Ok(true)) {
                return false;
            }
            known.put(&orig, s, &h);
            h
        }
    };
    // A teammate may have split this very file already; its copies say what it hashes to.
    let own = known.get(&mine).or_else(|| split_elsewhere(root, &ask.id, &ask.paths[0], now)).or_else(|| full(&mine, go));
    let Some(own) = own.filter(|_| stat(&mine) == Some(now)) else { return false };
    known.put(&mine, now, &own);
    own != theirs
}

/// The files older copies were made from, if they're here and haven't changed since.
fn original(root: &Path, src: &Source, ask: &Ask) -> Option<Vec<PathBuf>> {
    if ask.paths.len() != 1 || src.path == ask.paths[0] {
        // A sequence's other frames aren't listed in meta.json.
        return None;
    }
    let f = files(root, std::slice::from_ref(&src.path))?;
    let s = stat(&f)?;
    is_source(src, &src.path, s).then_some(f)
}

fn split_elsewhere(root: &Path, quick: &str, path: &str, now: Stat) -> Option<String> {
    let id = ids::copies_index(root).get(&format!("{}|{path}", now.size)).cloned()?;
    let src = source_of(root, &id)?;
    let hash = src.hash.clone()?;
    (id == split_id(quick, &hash) && src.mtime.is_some() && is_source(&src, path, now)).then_some(hash)
}

struct Task {
    root: PathBuf,
    ask: Ask,
    name: String,
}

#[derive(Default)]
struct Line {
    tasks: VecDeque<Task>,
    seen: HashSet<String>,
}

/// Checks items one at a time in the background, only while no review copies
/// are being made, reading at most half the time.
pub struct Checker {
    line: Arc<(Mutex<Line>, Condvar)>,
}

impl Checker {
    pub fn start(known: Arc<Known>, device: String, idle: impl Fn() -> bool + Send + 'static, changed: impl Fn() + Send + 'static) -> Checker {
        let line: Arc<(Mutex<Line>, Condvar)> = Arc::default();
        let l = line.clone();
        std::thread::spawn(move || loop {
            let t = {
                let mut q = l.0.lock().unwrap();
                while q.tasks.is_empty() {
                    q = l.1.wait(q).unwrap();
                }
                q.tasks.pop_front().unwrap()
            };
            let mut at = Instant::now();
            let mut go = |_n: usize| {
                std::thread::sleep(at.elapsed().min(Duration::from_millis(200)));
                while !idle() {
                    std::thread::sleep(Duration::from_secs(1));
                }
                at = Instant::now();
                true
            };
            go(0);
            let split = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| check(&t.root, &t.ask, &known, &device, &t.name, &mut go)));
            if matches!(split, Ok(true)) {
                changed();
            }
            l.0.lock().unwrap().seen.remove(&format!("{}|{}", t.root.display(), t.ask.paths[0]));
        });
        Checker { line }
    }

    pub fn add(&self, root: &Path, asks: Vec<Ask>, name: &str) {
        let mut q = self.line.0.lock().unwrap();
        for ask in asks {
            if ask.paths.is_empty() || !store::is_hex(&ask.id, 16) || !q.seen.insert(format!("{}|{}", root.display(), ask.paths[0])) {
                continue;
            }
            q.tasks.push_back(Task { root: root.to_path_buf(), ask, name: name.to_string() });
        }
        self.line.1.notify_one();
    }
}
