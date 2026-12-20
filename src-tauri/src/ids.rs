//! Content ids: the same for everyone with the file, whatever it's called or
//! wherever it is. 16 hex of xxh3 over the size, the first MiB and the last
//! MiB (a sequence: over the frame count and its first and last frames). Reads
//! at most 2 MiB per file, and never an online-only file.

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
