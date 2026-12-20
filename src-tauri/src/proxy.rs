//! Review copies. The computer that adds a file makes them, one job at a
//! time, into `cerno-data/media/<id>/`: review.mp4 (GOP 12, no B-frames),
//! scrub.mp4 (every frame a keyframe), poster.jpg, strip.jpg, or still.jpg for
//! stills, then meta.json last, so a teammate never sees half a set. A claim
//! file says who is making it, so two computers don't both do the work.

use crate::ffmpeg::{self, Tools};
use crate::store::{self, DATA};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// A claim nobody has touched for this long belongs to a computer that went away.
pub const STALE_MS: u64 = 3 * 60_000;
const HEARTBEAT: Duration = Duration::from_secs(30);

#[derive(Deserialize, Clone, Debug)]
pub struct Job {
    pub id: String,
    pub kind: String,
    pub paths: Vec<String>,
    pub fps: Option<(u32, u32)>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Progress {
    pub id: String,
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pct: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub(crate) struct Work {
    pub root: PathBuf,
    pub job: Job,
    pub name: String,
}

pub struct Maker {
    tx: Mutex<Sender<Work>>,
    queued: Arc<Mutex<HashSet<String>>>,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn dir_of(root: &Path, id: &str) -> PathBuf {
    root.join(DATA).join("media").join(id)
}

/// Someone else's live claim on this id: their name.
pub fn claimed_by(dir: &Path, own: &str, now: u64) -> Option<String> {
    for e in fs::read_dir(dir).ok()?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.starts_with("claim-") || name == own {
            continue;
        }
        let Ok(text) = fs::read_to_string(e.path()) else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        if now.saturating_sub(v["at"].as_u64().unwrap_or(0)) < STALE_MS {
            return Some(v["name"].as_str().unwrap_or("another computer").to_string());
        }
    }
    None
}

impl Maker {
    pub fn start(app: AppHandle, device: String) -> Maker {
        let (tx, rx) = mpsc::channel::<Work>();
        let queued = Arc::new(Mutex::new(HashSet::new()));
        let q = queued.clone();
        std::thread::spawn(move || {
            while let Ok(w) = rx.recv() {
                let key = format!("{}|{}", w.root.display(), w.job.id);
                let id = w.job.id.clone();
                let send = |p: Progress| {
                    let _ = app.emit("proxy:progress", p);
                };
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| make(&w, &device, &send)));
                match result {
                    Ok(Ok(true)) => send(Progress { id, state: "ready", ..Default::default() }),
                    Ok(Ok(false)) => {}
                    Ok(Err(e)) => send(Progress { id, state: "failed", error: Some(e), ..Default::default() }),
                    Err(_) => send(Progress { id, state: "failed", error: Some("Something went wrong making the review copy.".into()), ..Default::default() }),
                }
                q.lock().unwrap().remove(&key);
            }
        });
        Maker { tx: Mutex::new(tx), queued }
    }

    pub fn add(&self, root: &Path, jobs: Vec<Job>, name: &str) -> Vec<Progress> {
        let mut out = Vec::new();
        for job in jobs {
            if !store::is_hex(&job.id, 16) || job.paths.is_empty() {
                continue;
            }
            let key = format!("{}|{}", root.display(), job.id);
            if !self.queued.lock().unwrap().insert(key) {
                continue;
            }
            out.push(Progress { id: job.id.clone(), state: "waiting", ..Default::default() });
            let _ = self.tx.lock().unwrap().send(Work { root: root.to_path_buf(), job, name: name.to_string() });
        }
        out
    }
}

/// Keeps the claim fresh while the job runs; removes it when dropped.
struct Claim {
    file: PathBuf,
    stop: Arc<AtomicBool>,
}

impl Claim {
    fn take(dir: &Path, own: &str, device: &str, name: &str) -> Result<Claim, String> {
        let file = dir.join(own);
        let (device, name) = (device.to_string(), name.to_string());
        let body = move |at: u64| json!({ "device": device, "name": name, "at": at }).to_string();
        store::write_atomic(&file, body(now_ms()).as_bytes())?;
        let stop = Arc::new(AtomicBool::new(false));
        let (s, f, b) = (stop.clone(), file.clone(), body);
        std::thread::spawn(move || {
            let mut waited = Duration::ZERO;
            while !s.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(500));
                waited += Duration::from_millis(500);
                if waited >= HEARTBEAT && !s.load(Ordering::SeqCst) {
                    waited = Duration::ZERO;
                    let _ = store::write_atomic(&f, b(now_ms()).as_bytes());
                }
            }
        });
        Ok(Claim { file, stop })
    }
}

impl Drop for Claim {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = fs::remove_file(&self.file);
    }
}

fn part(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}.part"))
}

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// Make one item's review copies. Ok(false): skipped (done already, or someone else is on it).
pub(crate) fn make(w: &Work, device: &str, send: &dyn Fn(Progress)) -> Result<bool, String> {
    let id = &w.job.id;
    let dir = dir_of(&w.root, id);
    if dir.join("meta.json").exists() {
        return Ok(true);
    }
    let own = format!("claim-{}.json", &device[..16]);
    if let Some(by) = claimed_by(&dir, &own, now_ms()) {
        send(Progress { id: id.clone(), state: "claimed", by: Some(by), ..Default::default() });
        return Ok(false);
    }
    let sources: Vec<PathBuf> = w.job.paths.iter().map(|p| store::safe_join(&w.root, p)).collect::<Result<_, _>>()?;
    for src in &sources {
        let meta = fs::metadata(src).map_err(|_| "The file isn't there any more.".to_string())?;
        if crate::scan::online_only(&meta) {
            send(Progress { id: id.clone(), state: "offline", ..Default::default() });
            return Ok(false);
        }
    }
    let t = ffmpeg::tools()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _claim = Claim::take(&dir, &own, device, &w.name)?;
    send(Progress { id: id.clone(), state: "making", pct: Some(0.0), ..Default::default() });
    let meta = if w.job.kind == "image" { make_still(t, &sources[0], &dir)? } else { make_movie(t, w, &sources, &dir, id, send)? };
    let first = &sources[0];
    let source_name = if sources.len() > 1 { w.job.paths[0].rsplit('/').next().unwrap_or_default().to_string() } else { first.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default() };
    let size: u64 = sources.iter().filter_map(|p| fs::metadata(p).ok()).map(|m| m.len()).sum();
    let mut meta = meta;
    meta["format"] = json!(1);
    meta["id"] = json!(id);
    meta["kind"] = json!(w.job.kind);
    meta["source"] = json!({ "name": source_name, "size": size });
    meta["encoder"] = json!(format!("{} (ffmpeg {})", t.encoder.name(), t.version));
    meta["app"] = json!(format!("cerno {}", env!("CARGO_PKG_VERSION")));
    meta["madeAt"] = json!(now_ms());
    store::write_atomic(&dir.join("meta.json"), serde_json::to_string_pretty(&meta).unwrap().as_bytes())?;
    Ok(true)
}

fn finish(dir: &Path, names: &[&str]) -> Result<(), String> {
    for n in names {
        fs::rename(part(dir, n), dir.join(n)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The scale that keeps square pixels, an even size, and at most `max` wide.
fn fit(max: u32) -> String {
    format!("scale=w=trunc(min({max}\\,iw*sar)/2)*2:h=-2:flags=lanczos,setsar=1")
}

fn make_still(t: &Tools, src: &Path, dir: &Path) -> Result<serde_json::Value, String> {
    let still = |vf: String, out: PathBuf, q: &str| -> Result<(), String> {
        let args = vec!["-i".into(), s(src), "-frames:v".into(), "1".into(), "-vf".into(), vf, "-q:v".into(), q.into(), "-c:v".into(), "mjpeg".into(), "-f".into(), "image2".into(), "-update".into(), "1".into(), s(&out)];
        ffmpeg::run(t, &args, |_| {})
    };
    let made = still(format!("{},format=yuvj444p", fit(2560)), part(dir, "still.jpg"), "2");
    #[cfg(target_os = "macos")]
    let made = made.or_else(|_| sips(src, &part(dir, "still.jpg")));
    made?;
    still(format!("{},format=yuvj420p", fit(480)), part(dir, "poster.jpg"), "3").or_else(|_| fs::copy(part(dir, "still.jpg"), part(dir, "poster.jpg")).map(|_| ()).map_err(|e| e.to_string()))?;
    let p = ffmpeg::probe(t, &part(dir, "still.jpg"))?;
    finish(dir, &["still.jpg", "poster.jpg"])?;
    Ok(json!({ "frames": 1, "fps": [24, 1], "width": p.width, "height": p.height, "hasAudio": false, "codec": ffmpeg::probe(t, src).map(|x| x.codec).unwrap_or_default() }))
}

/// HEIC and PSD on a Mac, when this ffmpeg can't read them: macOS's own converter.
#[cfg(target_os = "macos")]
fn sips(src: &Path, out: &Path) -> Result<(), String> {
    let ok = std::process::Command::new("sips").args(["-s", "format", "jpeg", "-Z", "2560"]).arg(src).arg("--out").arg(out).output().map(|o| o.status.success()).unwrap_or(false);
    if ok {
        Ok(())
    } else {
        Err("Couldn't read this image.".into())
    }
}

fn make_movie(t: &Tools, w: &Work, sources: &[PathBuf], dir: &Path, id: &str, send: &dyn Fn(Progress)) -> Result<serde_json::Value, String> {
    let sequence = sources.len() > 1;
    let mut probe = ffmpeg::probe(t, &sources[0])?;
    let mut input: Vec<String> = Vec::new();
    let mut pre = String::new();
    let list = std::env::temp_dir().join(format!("cerno-{id}.ffconcat"));
    if sequence {
        let (n, d) = w.job.fps.unwrap_or((24, 1));
        probe.fps = (n, d);
        probe.frames = sources.len() as u64;
        probe.has_audio = false;
        probe.timecode = None;
        let mut text = String::from("ffconcat version 1.0\n");
        for p in sources {
            text.push_str(&format!("file '{}'\n", s(p).replace('\'', "'\\''")));
        }
        fs::write(&list, text).map_err(|e| e.to_string())?;
        input.extend(["-f".into(), "concat".into(), "-safe".into(), "0".into(), "-i".into(), s(&list)]);
        // Each image becomes exactly one frame at the chosen rate.
        pre = format!("setpts=N*{d}/{n}/TB,");
    } else {
        input.extend(["-i".into(), s(&sources[0])]);
    }
    let rate = format!("{}/{}", probe.fps.0, probe.fps.1);
    let expected = probe.frames.max(1) as f64;
    let graph = format!("[0:v]{pre}split=2[a][b];[a]{},format=yuv420p[r];[b]scale=w=640:h=-2:flags=bilinear,setsar=1,format=yuv420p[s]", fit(1920));
    let mut args = input;
    args.extend(["-filter_complex".into(), graph, "-map".into(), "[r]".into()]);
    if probe.has_audio {
        args.extend(["-map".into(), "0:a:0".into(), "-c:a".into(), "aac".into(), "-b:a".into(), "192k".into(), "-ac".into(), "2".into()]);
    }
    args.extend(t.encoder.review_args().into_iter().map(String::from));
    args.extend(["-r", &rate, "-fps_mode", "cfr", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-movflags", "+faststart", "-f", "mp4"].iter().map(|x| x.to_string()));
    args.push(s(&part(dir, "review.mp4")));
    args.extend(["-map".into(), "[s]".into(), "-an".into()]);
    args.extend(t.encoder.scrub_args().into_iter().map(String::from));
    args.extend(["-r", &rate, "-fps_mode", "cfr", "-movflags", "+faststart", "-f", "mp4"].iter().map(|x| x.to_string()));
    args.push(s(&part(dir, "scrub.mp4")));
    let mut last = 0.0f64;
    let result = ffmpeg::run(t, &args, |f| {
        let pct = (f as f64 / expected).min(0.99);
        if pct - last >= 0.01 {
            last = pct;
            send(Progress { id: id.to_string(), state: "making", pct: Some(pct * 0.95), ..Default::default() });
        }
    });
    let _ = fs::remove_file(&list);
    result?;
    // The proxy is what plays, so its own count is the truth.
    let frames = ffmpeg::count_frames(t, &part(dir, "review.mp4"))?;
    let review = ffmpeg::probe(t, &part(dir, "review.mp4"))?;
    let at = (frames as f64 * 0.1).floor() * probe.fps.1 as f64 / probe.fps.0 as f64;
    let poster = vec!["-ss".into(), format!("{at:.3}"), "-i".into(), s(&part(dir, "review.mp4")), "-frames:v".into(), "1".into(), "-vf".into(), "scale=480:-2,format=yuvj420p".into(), "-q:v".into(), "3".into(), "-c:v".into(), "mjpeg".into(), "-f".into(), "image2".into(), "-update".into(), "1".into(), s(&part(dir, "poster.jpg"))];
    ffmpeg::run(t, &poster, |_| {})?;
    let step = (frames / 20).max(1);
    let strip = vec!["-i".into(), s(&part(dir, "scrub.mp4")), "-vf".into(), format!("select=not(mod(n\\,{step})),scale=160:-2,tile=20x1,format=yuvj420p"), "-fps_mode".into(), "passthrough".into(), "-frames:v".into(), "1".into(), "-q:v".into(), "4".into(), "-c:v".into(), "mjpeg".into(), "-f".into(), "image2".into(), "-update".into(), "1".into(), s(&part(dir, "strip.jpg"))];
    ffmpeg::run(t, &strip, |_| {})?;
    finish(dir, &["review.mp4", "scrub.mp4", "poster.jpg", "strip.jpg"])?;
    let mut meta = json!({ "frames": frames, "fps": [probe.fps.0, probe.fps.1], "width": review.width, "height": review.height, "hasAudio": probe.has_audio, "codec": probe.codec });
    if let Some(tc) = probe.timecode {
        meta["dropFrame"] = json!(tc.contains(';'));
        meta["timecode"] = json!(tc);
    }
    Ok(meta)
}

/// meta.json text for each id that has review copies.
pub fn metas(root: &Path, ids: &[String]) -> serde_json::Map<String, serde_json::Value> {
    let mut out = serde_json::Map::new();
    for id in ids {
        if let Some(text) = store::media_file(root, id, "meta.json").and_then(|p| fs::read_to_string(p).ok()) {
            out.insert(id.clone(), json!(text));
        }
    }
    out
}
