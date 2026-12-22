//! Changes to review copies that already play: a scrub copy, a waveform or
//! the source's full hash, for copies made before Cerno made those, and color
//! put right. Each is made under a claim, and meta.json changes last.

use crate::color::{self, To};
use crate::ffmpeg::{self, Tools};
use crate::proxy::{claimed_by, dir_of, finish, fit_with, make_copies, now_ms, part, s, scrub_height, scrub_width, Claim, Job, Work};
use crate::store;
use serde_json::json;
use std::fs;
use std::path::Path;

/// Change meta.json as it is now. Only for the computer holding a claim.
fn change_meta(dir: &Path, change: impl FnOnce(&mut serde_json::Value)) -> Result<(), String> {
    let file = dir.join("meta.json");
    let mut meta: serde_json::Value = serde_json::from_str(&fs::read_to_string(&file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    change(&mut meta);
    store::write_atomic(&file, serde_json::to_string_pretty(&meta).unwrap().as_bytes())
}

/// Record the full hash of the file these copies were made from. False: not now.
pub(crate) fn add_hash(root: &Path, id: &str, hash: &str, device: &str, name: &str) -> Result<bool, String> {
    let dir = dir_of(root, id);
    let own = format!("claim-{}.json", &device[..16]);
    if claimed_by(&dir, &own, now_ms()).is_some() {
        return Ok(false);
    }
    let _claim = Claim::take(&dir, &own, device, name)?;
    change_meta(&dir, |m| m["source"]["hash"] = json!(hash))?;
    Ok(true)
}

/// A scrub copy for an item whose copies were made without one (`scrub:
/// false`: 0.1.1's cuts over 20 minutes), made from its review copy by a
/// computer that has that copy on disk. The item plays the whole time; the
/// new copy appears when meta.json changes, last. Ok(false): not now.
pub(crate) fn add_scrub(w: &Work, device: &str) -> Result<bool, String> {
    let dir = dir_of(&w.root, &w.job.id);
    let Ok(text) = fs::read_to_string(dir.join("meta.json")) else { return Ok(false) };
    let meta: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if meta["scrub"] != json!(false) || meta["kind"] == "image" {
        return Ok(true);
    }
    let own = format!("claim-{}.json", &device[..16]);
    if claimed_by(&dir, &own, now_ms()).is_some() {
        return Ok(false);
    }
    let review = dir.join("review.mp4");
    let on_disk = fs::metadata(&review).map(|m| !crate::scan::online_only(&m)).unwrap_or(false);
    if !on_disk {
        return Ok(false);
    }
    let t = ffmpeg::tools()?;
    let _claim = Claim::take(&dir, &own, device, &w.name)?;
    let frames = meta["frames"].as_u64().unwrap_or(0);
    let (n, d) = (meta["fps"][0].as_f64().unwrap_or(24.0), meta["fps"][1].as_f64().unwrap_or(1.0));
    let fps = if n > 0.0 && d > 0.0 { n / d } else { 24.0 };
    let (rw, rh) = (meta["width"].as_u64().unwrap_or(1920) as u32, meta["height"].as_u64().unwrap_or(1080) as u32);
    let sw = scrub_width(frames as f64 / fps).min(rw);
    let mut args: Vec<String> = vec!["-i".into(), s(&review), "-map".into(), "0:v:0".into(), "-an".into(), "-vf".into(), format!("{},format=yuv420p", fit_with(sw, "bilinear", color::RIGHT, To::Movie))];
    args.extend(t.encoder.scrub_args(ffmpeg::scrub_kbps(sw, scrub_height(sw, rw, rh), fps)));
    args.extend(color::TAGS.map(String::from));
    // Frame for frame: the review copy is already constant-rate.
    args.extend(["-fps_mode", "passthrough", "-movflags", "+faststart", "-f", "mp4"].iter().map(|x| x.to_string()));
    args.push(s(&part(&dir, "scrub.mp4")));
    let made = ffmpeg::run(t, &args, |_| {}).and_then(|_| ffmpeg::count_frames(t, &part(&dir, "scrub.mp4")));
    if made != Ok(frames) {
        let _ = fs::remove_file(part(&dir, "scrub.mp4"));
        return Err(made.map_or_else(|e| e, |got| format!("scrub copy has {got} frames, not {frames}")));
    }
    finish(&dir, &["scrub.mp4"])?;
    change_meta(&dir, |m| {
        if let Some(m) = m.as_object_mut() {
            m.remove("scrub");
        }
    })?;
    Ok(true)
}

pub(crate) fn write_wave(t: &Tools, sound: &Path, dir: &Path, seconds: f64) -> Result<(), String> {
    let peaks = ffmpeg::wave(t, sound, ffmpeg::wave_buckets(seconds))?;
    store::write_atomic(&dir.join("wave.bin"), &peaks)
}

/// A waveform for an item whose copies were made before Cerno drew them
/// (0.1.x), from its own sound, by a computer that has it on disk.
pub(crate) fn add_wave(w: &Work, device: &str) -> Result<bool, String> {
    let dir = dir_of(&w.root, &w.job.id);
    let Ok(text) = fs::read_to_string(dir.join("meta.json")) else { return Ok(false) };
    let meta: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if meta["hasAudio"] != json!(true) || meta["wave"] == json!(true) {
        return Ok(true);
    }
    let own = format!("claim-{}.json", &device[..16]);
    if claimed_by(&dir, &own, now_ms()).is_some() {
        return Ok(false);
    }
    let sound = ["audio.m4a", "review.mp4"].iter().map(|n| dir.join(n)).find(|p| fs::metadata(p).map(|m| !crate::scan::online_only(&m)).unwrap_or(false));
    let Some(sound) = sound else { return Ok(false) };
    let t = ffmpeg::tools()?;
    let _claim = Claim::take(&dir, &own, device, &w.name)?;
    let frames = meta["frames"].as_f64().unwrap_or(0.0);
    let (n, d) = (meta["fps"][0].as_f64().unwrap_or(24.0), meta["fps"][1].as_f64().unwrap_or(1.0));
    let seconds = if n > 0.0 && d > 0.0 { frames * d / n } else { frames / 24.0 };
    write_wave(t, &sound, &dir, seconds)?;
    change_meta(&dir, |m| m["wave"] = json!(true))?;
    Ok(true)
}

/// Copies made before 0.4 could have the wrong color (color.rs). A computer
/// with the original on disk checks: right already, and meta.json says so;
/// otherwise the copies are made again. Same frames, so notes still fit.
pub(crate) fn fix_color(w: &Work, device: &str) -> Result<bool, String> {
    let dir = dir_of(&w.root, &w.job.id);
    let Ok(text) = fs::read_to_string(dir.join("meta.json")) else { return Ok(false) };
    let meta: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if meta["color"] == json!(color::RIGHT) {
        return Ok(true);
    }
    let own = format!("claim-{}.json", &device[..16]);
    let source = store::safe_join(&w.root, &w.job.paths[0])?;
    let on_disk = fs::metadata(&source).map(|m| !crate::scan::online_only(&m)).unwrap_or(false);
    if !on_disk || claimed_by(&dir, &own, now_ms()).is_some() {
        return Ok(false);
    }
    let kind = meta["kind"].as_str().unwrap_or("video").to_string();
    if color::was_right(ffmpeg::tools()?, &source, &kind)? {
        let _claim = Claim::take(&dir, &own, device, &w.name)?;
        change_meta(&dir, |m| m["color"] = json!(color::RIGHT))?;
        return Ok(true);
    }
    let fps = match (meta["fps"][0].as_u64(), meta["fps"][1].as_u64()) {
        (Some(n), Some(d)) if n > 0 && d > 0 => Some((n as u32, d as u32)),
        _ => None,
    };
    // Quietly: the item plays from the copies it has until these are done.
    let again = Work { root: w.root.clone(), job: Job { id: w.job.id.clone(), kind, paths: w.job.paths.clone(), fps }, name: w.name.clone() };
    make_copies(&again, device, &|_| {})
}
