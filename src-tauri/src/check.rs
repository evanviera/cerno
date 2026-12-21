//! Is this movie something Cerno can review? Before a file is listed, ffprobe
//! reads its header (a few kilobytes) to see that it has a picture. Sound-only
//! movies (an MXF audio track, a .mov stem) and files ffprobe can't read are
//! left out of the list. Never runs on online-only files.

use crate::ffmpeg::{self, Tools};
use crate::store;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

/// Files read at once: ffprobe is quick, but a folder of 200 movies on a
/// synced drive shouldn't wait for one after another.
const WORKERS: usize = 4;

#[derive(Deserialize, Clone, Debug)]
pub struct CheckItem {
    pub id: String,
    pub path: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Verdict {
    pub id: String,
    /// "ok", "no-picture" (sound only), "unreadable", "offline" (not checked: online only) or "missing".
    pub verdict: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Running time: tells a new version from a different thing (src/lib/versions.ts).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seconds: Option<f64>,
}

pub fn seconds_of(p: &ffmpeg::Probe) -> Option<f64> {
    (p.frames > 0 && p.fps.0 > 0).then(|| p.frames as f64 * p.fps.1 as f64 / p.fps.0 as f64)
}

pub fn verdict_of(probe: Result<ffmpeg::Probe, String>) -> (&'static str, Option<String>) {
    match probe {
        Ok(p) if p.width > 0 && p.height > 0 => ("ok", None),
        Ok(_) => ("no-picture", Some(ffmpeg::NO_PICTURE.into())),
        Err(e) if e == ffmpeg::NO_PICTURE => ("no-picture", Some(e)),
        Err(e) => ("unreadable", Some(e)),
    }
}

fn check_one(t: &Tools, root: &Path, item: &CheckItem) -> Verdict {
    let mut seconds = None;
    let (verdict, reason) = match store::safe_join(root, &item.path) {
        Err(e) => ("missing", Some(e)),
        Ok(file) => match std::fs::metadata(&file) {
            Err(_) => ("missing", Some("The file isn't there any more.".into())),
            Ok(m) if crate::scan::online_only(&m) => ("offline", None),
            Ok(_) => {
                let probe = ffmpeg::probe(t, &file);
                seconds = probe.as_ref().ok().and_then(seconds_of);
                verdict_of(probe)
            }
        },
    };
    Verdict { id: item.id.clone(), verdict, reason, seconds }
}

pub fn check_all(t: &Tools, root: &Path, items: &[CheckItem]) -> Vec<Verdict> {
    let next = AtomicUsize::new(0);
    let out = Mutex::new(vec![None; items.len()]);
    std::thread::scope(|s| {
        for _ in 0..WORKERS.min(items.len()) {
            s.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::SeqCst);
                let Some(item) = items.get(i) else { break };
                let v = check_one(t, root, item);
                out.lock().unwrap()[i] = Some(v);
            });
        }
    });
    out.into_inner().unwrap().into_iter().flatten().collect()
}
