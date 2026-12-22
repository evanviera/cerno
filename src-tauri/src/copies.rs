//! Having a live session's review copies on this disk before it starts. In a
//! cloud folder a teammate's copies are often online only, and a player that
//! waits on the cloud for every step can't keep up with the leader. Joining a
//! session is what asks for them; nothing here reads an original.

use crate::{scan, store};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// What smooth playback reads. The waveform and stills for the list are small and come on their own.
const PLAYED: [&str; 4] = ["scrub.mp4", "audio.m4a", "still.jpg", "review.mp4"];

fn files(root: &Path, id: &str) -> Vec<(PathBuf, fs::Metadata)> {
    PLAYED.iter().filter_map(|f| store::media_file(root, id, f)).filter_map(|p| fs::metadata(&p).ok().map(|m| (p, m))).collect()
}

/// "here": ready to play from this disk. "cloud": copies exist, some online only. "none": not made (or not synced) yet.
pub fn state(root: &Path, id: &str) -> &'static str {
    let files = files(root, id);
    let made = store::media_file(root, id, "meta.json").is_some_and(|p| p.is_file()) && files.iter().any(|(p, _)| p.ends_with("review.mp4") || p.ends_with("still.jpg"));
    if !made {
        "none"
    } else if files.iter().any(|(_, m)| scan::online_only(m)) {
        "cloud"
    } else {
        "here"
    }
}

/// Which download is wanted now: a newer ask, or a stop, ends the one running.
#[derive(Default)]
pub struct Turn(AtomicU64);

impl Turn {
    pub fn take(&self) -> u64 {
        self.0.fetch_add(1, Ordering::SeqCst) + 1
    }
    pub fn is(&self, turn: u64) -> bool {
        self.0.load(Ordering::SeqCst) == turn
    }
}

/// Bring one item's online-only copies down. False if it was stopped on the way.
pub fn fetch(root: &Path, id: &str, wanted: impl Fn() -> bool, mut progress: impl FnMut(f64)) -> Result<bool, String> {
    let paths: Vec<PathBuf> = files(root, id).into_iter().filter(|(_, m)| scan::online_only(m)).map(|(p, _)| p).collect();
    store::read_through(&paths, |done, total| {
        progress(if total == 0 { 1.0 } else { done as f64 / total as f64 });
        wanted()
    })
}
