//! A folder sent to a client, as one zip that's never written anywhere. The
//! files go in as they are (EXRs and movies don't get smaller), so where every
//! byte of the zip comes from follows from the names and sizes alone, and any
//! stretch of it can be read on its own. That lets a folder travel exactly
//! like one big file: in parts, several at once, carrying on after a stop.
//!
//! The same folder always gives the same bytes: an upload that carries on
//! seals some of them again, and must never seal different ones.

use crate::{scan, store};
use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use walkdir::WalkDir;

pub const MAX_FILES: usize = 50_000;
/// Where a size or place no longer fits the zip's first format (zip64 takes over).
const BIG: u64 = 0xffff_ffff;
/// The files' real modified time, in UTC (the zip's own is local time, to two seconds).
const STAMP: u64 = 9;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Entry {
    /// Inside the picked folder, with `/`.
    pub path: String,
    pub size: u64,
    /// Modified time, ms.
    pub mtime: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Listing {
    root: PathBuf,
    /// What the folder is called in the zip.
    name: String,
    entries: Vec<Entry>,
}

pub struct Bundle {
    listing: Listing,
    /// Where each file's record starts.
    starts: Vec<u64>,
    /// Where the list of files at the end starts, and the zip's size.
    list_at: u64,
    pub size: u64,
    /// Checksums known so far, also kept on disk: working one out means reading the file.
    sums: Mutex<Vec<Option<u32>>>,
    sums_file: PathBuf,
}

/// Files the system leaves in folders, hidden files, and what Forme's own apps
/// keep there (a review folder's notes aren't for the client).
fn left_out(name: &str) -> bool {
    name.starts_with('.') || matches!(name, "cerno-data" | "atrium-data" | "Icon\r") || matches!(name.to_ascii_lowercase().as_str(), "thumbs.db" | "desktop.ini")
}

/// Everything in a folder a client should get, and whether all of it is on this computer.
pub fn list(root: &Path) -> Result<(Listing, bool), String> {
    let name = root.file_name().map(|n| n.to_string_lossy().replace('\\', "_")).unwrap_or_else(|| "Files".into());
    let mut entries = Vec::new();
    let mut local = true;
    let walk = WalkDir::new(root).follow_links(false).into_iter().filter_entry(|e| e.depth() == 0 || !left_out(&e.file_name().to_string_lossy()));
    for e in walk {
        // Leaving out what can't be read would send less than the person thinks.
        let e = e.map_err(|e| format!("Part of {name} can't be read: {e}"))?;
        if !e.file_type().is_file() {
            continue;
        }
        if entries.len() == MAX_FILES {
            return Err(format!("{name} has more than {MAX_FILES} files. Send it in smaller folders."));
        }
        let meta = e.metadata().map_err(|e| e.to_string())?;
        let path = scan::relative(root, e.path()).ok_or("bad path")?;
        if path.len() + name.len() + 1 > u16::MAX as usize {
            return Err(format!("A file name in {name} is too long to send."));
        }
        local &= !scan::online_only(&meta);
        entries.push(Entry { path, size: meta.len(), mtime: scan::mtime_ms(&meta) });
    }
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok((Listing { root: root.to_path_buf(), name, entries }, local))
}

impl Listing {
    pub fn name(&self) -> &str {
        &self.name
    }
    pub fn files(&self) -> usize {
        self.entries.len()
    }
    /// The same for the same files, unchanged.
    pub fn id(&self) -> String {
        format!("{:032x}", xxhash_rust::xxh3::xxh3_128(&serde_json::to_vec(self).unwrap_or_default()))
    }
    fn zip_name(&self, e: &Entry) -> String {
        // Windows reads a backslash as another folder.
        format!("{}/{}", self.name, e.path.replace('\\', "_"))
    }
}

/// Date and time the way zip writes them, in UTC.
fn dos_time(ms: u64) -> (u16, u16) {
    let secs = ms / 1000;
    let (days, rest) = ((secs / 86_400) as i64, secs % 86_400);
    // Days since 1970 to a date (Howard Hinnant's civil_from_days).
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z % 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    if year < 1980 {
        return (0, 33); // the earliest there is
    }
    let year = (year - 1980).min(127);
    (((rest / 3600) << 11 | (rest % 3600 / 60) << 5 | rest % 60 / 2) as u16, (year << 9 | month << 5 | day) as u16)
}

struct Out(Vec<u8>);
impl Out {
    fn u16(&mut self, n: u16) -> &mut Self {
        self.0.extend(n.to_le_bytes());
        self
    }
    fn u32(&mut self, n: u32) -> &mut Self {
        self.0.extend(n.to_le_bytes());
        self
    }
    fn u64(&mut self, n: u64) -> &mut Self {
        self.0.extend(n.to_le_bytes());
        self
    }
    fn stamp(&mut self, mtime: u64) -> &mut Self {
        self.u16(0x5455).u16(5);
        self.0.push(1);
        self.u32((mtime / 1000).min(i32::MAX as u64) as u32)
    }
}

fn small(n: u64) -> u32 {
    n.min(BIG) as u32
}

impl Bundle {
    pub fn new(listing: Listing, sums_file: PathBuf) -> Bundle {
        let mut at = 0;
        let mut list = 0;
        let mut starts = Vec::with_capacity(listing.entries.len());
        for e in &listing.entries {
            starts.push(at);
            let name = listing.zip_name(e).len() as u64;
            let big = e.size >= BIG;
            list += 46 + name + STAMP + if big || at >= BIG { 4 + if big { 16 } else { 0 } + if at >= BIG { 8 } else { 0 } } else { 0 };
            at += 30 + name + STAMP + if big { 20 } else { 0 } + e.size;
        }
        let n = listing.entries.len();
        let end = if n >= 0xffff || at >= BIG || list >= BIG { 56 + 20 + 22 } else { 22 };
        let mut sums = vec![None; n];
        for r in std::fs::read(&sums_file).unwrap_or_default().chunks_exact(8) {
            let i = u32::from_le_bytes([r[0], r[1], r[2], r[3]]) as usize;
            if i < n {
                sums[i] = Some(u32::from_le_bytes([r[4], r[5], r[6], r[7]]));
            }
        }
        Bundle { listing, starts, list_at: at, size: at + list + end, sums: Mutex::new(sums), sums_file }
    }

    /// Open a file as it was when the folder was picked.
    fn open(&self, i: usize) -> Result<File, String> {
        let f = File::open(self.listing.root.join(&self.listing.entries[i].path)).map_err(|e| self.gone(i, e))?;
        self.check(i, &f)?;
        Ok(f)
    }
    fn check(&self, i: usize, f: &File) -> Result<(), String> {
        let e = &self.listing.entries[i];
        let m = f.metadata().map_err(|e| self.gone(i, e))?;
        if m.len() != e.size || scan::mtime_ms(&m) != e.mtime {
            return Err(format!("{} changed while it was being sent.", e.path));
        }
        Ok(())
    }
    fn gone(&self, i: usize, e: std::io::Error) -> String {
        match e.kind() {
            std::io::ErrorKind::NotFound => format!("{} isn't there any more.", self.listing.entries[i].path),
            _ => format!("{}: {e}", self.listing.entries[i].path),
        }
    }

    fn keep_sum(&self, i: usize, sum: u32) {
        let mut sums = self.sums.lock().unwrap();
        if sums[i].is_some() {
            return;
        }
        sums[i] = Some(sum);
        // Only saves reading the file again after a restart, so failing is fine.
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&self.sums_file) {
            let mut r = [0u8; 8];
            r[..4].copy_from_slice(&(i as u32).to_le_bytes());
            r[4..].copy_from_slice(&sum.to_le_bytes());
            let _ = f.write_all(&r);
        }
    }

    fn sum(&self, i: usize) -> Result<u32, String> {
        if let Some(s) = self.sums.lock().unwrap()[i] {
            return Ok(s);
        }
        let mut f = self.open(i)?;
        let mut h = crc32fast::Hasher::new();
        let mut buf = vec![0u8; 1 << 20];
        let mut left = self.listing.entries[i].size;
        while left > 0 {
            let n = buf.len().min(left as usize);
            f.read_exact(&mut buf[..n]).map_err(|e| self.gone(i, e))?;
            h.update(&buf[..n]);
            left -= n as u64;
        }
        self.check(i, &f)?;
        let s = h.finalize();
        self.keep_sum(i, s);
        Ok(s)
    }

    /// What comes before a file's bytes.
    fn head(&self, i: usize) -> Result<Vec<u8>, String> {
        let e = &self.listing.entries[i];
        let name = self.listing.zip_name(e);
        let (time, date) = dos_time(e.mtime);
        let big = e.size >= BIG;
        let mut o = Out(Vec::with_capacity(60 + name.len()));
        o.u32(0x0403_4b50).u16(if big { 45 } else { 20 }).u16(0x0800).u16(0).u16(time).u16(date);
        o.u32(self.sum(i)?).u32(small(e.size)).u32(small(e.size));
        o.u16(name.len() as u16).u16(STAMP as u16 + if big { 20 } else { 0 });
        o.0.extend(name.as_bytes());
        o.stamp(e.mtime);
        if big {
            o.u16(1).u16(16).u64(e.size).u64(e.size);
        }
        Ok(o.0)
    }
    fn head_len(&self, i: usize) -> u64 {
        self.starts.get(i + 1).copied().unwrap_or(self.list_at) - self.starts[i] - self.listing.entries[i].size
    }

    /// The list of files at the end of the zip.
    fn list(&self) -> Result<Vec<u8>, String> {
        let mut o = Out(Vec::with_capacity((self.size - self.list_at) as usize));
        for (i, e) in self.listing.entries.iter().enumerate() {
            let name = self.listing.zip_name(e);
            let (time, date) = dos_time(e.mtime);
            let (big, far) = (e.size >= BIG, self.starts[i] >= BIG);
            let more = if big { 16 } else { 0 } + if far { 8 } else { 0 };
            // 3: made on Unix, so the permissions below count.
            o.u32(0x0201_4b50).u16(3 << 8 | 45).u16(if more > 0 { 45 } else { 20 }).u16(0x0800).u16(0).u16(time).u16(date);
            o.u32(self.sum(i)?).u32(small(e.size)).u32(small(e.size));
            o.u16(name.len() as u16).u16(STAMP as u16 + if more > 0 { 4 + more } else { 0 }).u16(0).u16(0).u16(0);
            o.u32(0o100_644 << 16).u32(small(self.starts[i]));
            o.0.extend(name.as_bytes());
            o.stamp(e.mtime);
            if more > 0 {
                o.u16(1).u16(more);
                if big {
                    o.u64(e.size).u64(e.size);
                }
                if far {
                    o.u64(self.starts[i]);
                }
            }
        }
        let n = self.listing.entries.len() as u64;
        let len = o.0.len() as u64;
        if n >= 0xffff || self.list_at >= BIG || len >= BIG {
            o.u32(0x0606_4b50).u64(44).u16(3 << 8 | 45).u16(45).u32(0).u32(0).u64(n).u64(n).u64(len).u64(self.list_at);
            o.u32(0x0706_4b50).u32(0).u64(self.list_at + len).u32(1);
        }
        let few = n.min(0xffff) as u16;
        o.u32(0x0605_4b50).u16(0).u16(0).u16(few).u16(few).u32(small(len)).u32(small(self.list_at)).u16(0);
        Ok(o.0)
    }

    /// `length` bytes from `offset` of the zip (fewer only at its end).
    pub fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, String> {
        let end = self.size.min(offset.saturating_add(length));
        let mut out = vec![0u8; end.saturating_sub(offset) as usize];
        // Put `bytes`, which belong at `at` in the zip, where they fall in `out`.
        let put = |out: &mut [u8], at: u64, bytes: &[u8]| {
            let (a, b) = (at.max(offset), (at + bytes.len() as u64).min(end));
            if a < b {
                out[(a - offset) as usize..(b - offset) as usize].copy_from_slice(&bytes[(a - at) as usize..(b - at) as usize]);
            }
        };
        let first = self.starts.partition_point(|s| *s <= offset).saturating_sub(1);
        for i in first..self.starts.len() {
            let start = self.starts[i];
            if start >= end {
                break;
            }
            let size = self.listing.entries[i].size;
            let data = start + self.head_len(i);
            let (a, b) = (data.max(offset), (data + size).min(end));
            if a < b {
                let mut f = self.open(i)?;
                f.seek(SeekFrom::Start(a - data)).map_err(|e| self.gone(i, e))?;
                let bytes = &mut out[(a - offset) as usize..(b - offset) as usize];
                f.read_exact(bytes).map_err(|e| self.gone(i, e))?;
                self.check(i, &f)?;
                // All of it is here: its checksum comes for free.
                if b - a == size {
                    self.keep_sum(i, crc32fast::hash(bytes));
                }
            }
            if data > offset {
                put(&mut out, start, &self.head(i)?);
            }
        }
        if end > self.list_at {
            put(&mut out, self.list_at, &self.list()?);
        }
        Ok(out)
    }
}

pub fn save(file: &Path, listing: &Listing) -> Result<(), String> {
    store::write_private(file, &serde_json::to_vec(listing).map_err(|e| e.to_string())?)
}

pub fn load(file: &Path) -> Option<Listing> {
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}
