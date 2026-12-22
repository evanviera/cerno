//! ffmpeg and ffprobe: finding them, picking the best H.264 encoder this
//! computer has, reading a source's facts, and running a job with progress.
//! Release builds bundle an LGPL ffmpeg next to the app (scripts/fetch-ffmpeg.mjs);
//! development falls back to one on the PATH.

use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, PartialEq)]
#[allow(dead_code)] // each system uses its own few
pub enum Encoder {
    VideoToolbox,
    Nvenc,
    Qsv,
    Amf,
    MediaFoundation,
    OpenH264,
    X264,
}

impl Encoder {
    pub fn name(self) -> &'static str {
        match self {
            Encoder::VideoToolbox => "h264_videotoolbox",
            Encoder::Nvenc => "h264_nvenc",
            Encoder::Qsv => "h264_qsv",
            Encoder::Amf => "h264_amf",
            Encoder::MediaFoundation => "h264_mf",
            Encoder::OpenH264 => "libopenh264",
            Encoder::X264 => "libx264",
        }
    }

    /// Hardware first, then software. libx264 is GPL, so release builds don't
    /// have it; it's here for development machines.
    fn preference() -> &'static [Encoder] {
        #[cfg(target_os = "macos")]
        return &[Encoder::VideoToolbox, Encoder::X264, Encoder::OpenH264];
        #[cfg(windows)]
        return &[Encoder::Nvenc, Encoder::Qsv, Encoder::Amf, Encoder::MediaFoundation, Encoder::X264, Encoder::OpenH264];
        #[cfg(not(any(target_os = "macos", windows)))]
        return &[Encoder::Nvenc, Encoder::X264, Encoder::OpenH264];
    }

    /// The review copy: GOP 12, no B-frames, so any frame is at most 11
    /// decodes from a keyframe. `kbps` is the average rate (see `review_kbps`).
    pub fn review_args(self, kbps: u32) -> Vec<String> {
        let mut a = self.rate_args(kbps);
        if matches!(self, Encoder::X264) {
            a.extend(["-x264-params".into(), "keyint=12:min-keyint=12:scenecut=0:bframes=0".into()]);
        }
        if !matches!(self, Encoder::MediaFoundation | Encoder::OpenH264) {
            a.extend(["-profile:v".into(), "high".into()]);
        }
        a.extend(["-g", "12", "-bf", "0"].map(String::from));
        a
    }

    /// The scrub copy: every frame a keyframe, small.
    pub fn scrub_args(self, kbps: u32) -> Vec<String> {
        let mut a = self.rate_args(kbps);
        a.extend(["-g", "1", "-bf", "0"].map(String::from));
        a
    }

    /// An average bitrate with a ceiling, the same way on every encoder, so a
    /// copy's size is predictable (a feature-length cut has to fit in a team folder).
    fn rate_args(self, kbps: u32) -> Vec<String> {
        let (avg, max, buf) = (format!("{kbps}k"), format!("{}k", kbps * 8 / 5), format!("{}k", kbps * 2));
        let mut a: Vec<String> = vec!["-c:v".into(), self.name().into()];
        let rest: Vec<&str> = match self {
            Encoder::VideoToolbox => vec!["-b:v", &avg, "-maxrate", &max, "-bufsize", &buf, "-allow_sw", "1"],
            Encoder::Nvenc => vec!["-preset", "p5", "-rc", "vbr", "-b:v", &avg, "-maxrate", &max, "-bufsize", &buf],
            Encoder::Qsv => vec!["-b:v", &avg, "-maxrate", &max, "-bufsize", &buf],
            Encoder::Amf => vec!["-quality", "quality", "-rc", "vbr_peak", "-b:v", &avg, "-maxrate", &max],
            Encoder::MediaFoundation => vec!["-b:v", &avg],
            Encoder::OpenH264 => vec!["-b:v", &avg, "-allow_skip_frames", "0"],
            Encoder::X264 => vec!["-preset", "veryfast", "-crf", "20", "-maxrate", &max, "-bufsize", &buf],
        };
        a.extend(rest.into_iter().map(String::from));
        a
    }
}

/// Bits per pixel per frame for each copy. 1080p at 24 fps comes to about 10
/// Mbit/s for review and about 2 Mbit/s for the 640-wide scrub copy.
pub fn review_kbps(width: u32, height: u32, fps: f64) -> u32 {
    kbps(width, height, fps, 0.2, 2_500, 40_000)
}

/// 640 px copies at 0.4 bits a pixel; the 384 px ones of long cuts at 0.3
/// (about 0.6 Mbit/s, 430 MB for a 97-minute cut).
pub fn scrub_kbps(width: u32, height: u32, fps: f64) -> u32 {
    if width > 400 {
        kbps(width, height, fps, 0.4, 800, 8_000)
    } else {
        kbps(width, height, fps, 0.3, 300, 4_000)
    }
}

fn kbps(width: u32, height: u32, fps: f64, bpp: f64, lo: u32, hi: u32) -> u32 {
    let fps = if fps.is_finite() && fps > 0.0 { fps.min(120.0) } else { 24.0 };
    ((width as f64 * height as f64 * fps * bpp / 1000.0).round() as u32).clamp(lo, hi)
}

pub struct Tools {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub encoder: Encoder,
    pub version: String,
}

fn exe(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// Next to the app (bundled), then the PATH, then the usual install places.
pub fn find(name: &str) -> Option<PathBuf> {
    let file = exe(name);
    let mut places: Vec<PathBuf> = Vec::new();
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
        places.push(dir.join(&file));
    }
    if let Some(path) = std::env::var_os("PATH") {
        places.extend(std::env::split_paths(&path).map(|d| d.join(&file)));
    }
    for d in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        places.push(Path::new(d).join(&file));
    }
    // Debug builds have empty stand-ins next to the app (build.rs).
    places.into_iter().find(|p| std::fs::metadata(p).map(|m| m.is_file() && m.len() > 0).unwrap_or(false))
}

pub fn command(path: &Path) -> Command {
    let mut c = Command::new(path);
    c.stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

/// Encode a few black frames with `enc`. The frames come in on stdin as raw
/// video: the bundled Mac ffmpeg has no input devices (no lavfi), and this test
/// must not depend on anything a review copy doesn't need.
pub fn works(ffmpeg: &Path, enc: Encoder) -> bool {
    const W: usize = 320;
    const H: usize = 240;
    let mut c = command(ffmpeg);
    c.args(["-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", "320x240", "-r", "24", "-i", "pipe:0", "-frames:v", "3"]);
    c.args(enc.review_args(2_000));
    c.args(["-f", "null", "-"]).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    let Ok(mut child) = c.spawn() else { return false };
    if let Some(mut input) = child.stdin.take() {
        // black in video range: Y 16, U and V 128
        let mut frame = vec![16u8; W * H];
        frame.resize(W * H * 3 / 2, 128);
        for _ in 0..3 {
            if input.write_all(&frame).is_err() {
                break; // it gave up early; its exit status says why
            }
        }
    }
    child.wait().map(|s| s.success()).unwrap_or(false)
}

static TOOLS: OnceLock<Result<Tools, String>> = OnceLock::new();

/// Found once per launch. An error says what's missing.
pub fn tools() -> Result<&'static Tools, String> {
    TOOLS
        .get_or_init(|| {
            let ffmpeg = find("ffmpeg").ok_or("Cerno couldn't find ffmpeg, which it uses to make review copies.")?;
            let ffprobe = find("ffprobe").ok_or("Cerno couldn't find ffprobe.")?;
            let listed = command(&ffmpeg).args(["-hide_banner", "-encoders"]).output().map_err(|e| e.to_string())?;
            let listed = String::from_utf8_lossy(&listed.stdout).into_owned();
            let encoder = Encoder::preference()
                .iter()
                .copied()
                .find(|e| listed.contains(&format!(" {} ", e.name())) && works(&ffmpeg, *e))
                .ok_or("This ffmpeg has no H.264 encoder that works here.")?;
            let version = command(&ffmpeg).arg("-version").output().ok().and_then(|o| String::from_utf8_lossy(&o.stdout).split_whitespace().nth(2).map(str::to_string)).unwrap_or_default();
            Ok(Tools { ffmpeg, ffprobe, encoder, version })
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// A "movie" with no picture (sound only, or not a movie at all): left out of the list.
pub const NO_PICTURE: &str = "This file has no picture Cerno can read.";

/// What ffprobe says about a file's first video stream (and whether it has sound).
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Probe {
    pub width: u32,
    pub height: u32,
    pub fps: (u32, u32),
    pub frames: u64,
    pub codec: String,
    pub timecode: Option<String>,
    pub has_audio: bool,
    /// As ffprobe names them; the color space is empty when the file doesn't say.
    pub pix_fmt: String,
    pub color_space: String,
}

pub fn parse_rate(s: &str) -> Option<(u32, u32)> {
    let (n, d) = s.split_once('/').unwrap_or((s, "1"));
    let (n, d): (u32, u32) = (n.trim().parse().ok()?, d.trim().parse().ok()?);
    (n > 0 && d > 0 && n / d <= 240).then_some((n, d))
}

pub fn parse_probe(json: &Value) -> Option<Probe> {
    let streams = json["streams"].as_array()?;
    let v = streams.iter().find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"].as_i64() != Some(1))?;
    let fps = v["r_frame_rate"].as_str().and_then(parse_rate).filter(|r| r.0 / r.1 <= 120).or_else(|| v["avg_frame_rate"].as_str().and_then(parse_rate)).unwrap_or((24, 1));
    let duration: f64 = v["duration"].as_str().or(json["format"]["duration"].as_str()).and_then(|d| d.parse().ok()).unwrap_or(0.0);
    let frames = v["nb_frames"].as_str().and_then(|n| n.parse().ok()).unwrap_or_else(|| (duration * fps.0 as f64 / fps.1 as f64).round() as u64);
    let tc = |t: &Value| t["tags"]["timecode"].as_str().map(str::to_string);
    let timecode = tc(v).or_else(|| tc(&json["format"])).or_else(|| streams.iter().find_map(tc));
    Some(Probe {
        width: v["width"].as_u64().unwrap_or(0) as u32,
        height: v["height"].as_u64().unwrap_or(0) as u32,
        fps,
        frames,
        codec: v["codec_name"].as_str().unwrap_or_default().to_string(),
        timecode,
        has_audio: streams.iter().any(|s| s["codec_type"] == "audio"),
        pix_fmt: v["pix_fmt"].as_str().unwrap_or_default().to_string(),
        color_space: v["color_space"].as_str().filter(|c| *c != "unknown").unwrap_or_default().to_string(),
    })
}

pub fn probe(t: &Tools, file: &Path) -> Result<Probe, String> {
    let out = command(&t.ffprobe).args(["-v", "error", "-print_format", "json", "-show_streams", "-show_format"]).arg(file).output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(first_line(&out.stderr, "ffprobe couldn't read this file."));
    }
    let json: Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    parse_probe(&json).ok_or_else(|| NO_PICTURE.into())
}

/// The color space the first frame itself carries, if it says (a file and its frames can disagree).
pub fn frame_color(t: &Tools, file: &Path) -> Option<String> {
    let out = command(&t.ffprobe).args(["-v", "error", "-select_streams", "v:0", "-read_intervals", "%+#1", "-show_entries", "frame=color_space", "-of", "default=nw=1:nk=1"]).arg(file).output().ok()?;
    let said = String::from_utf8_lossy(&out.stdout).lines().next()?.trim().to_string();
    (!said.is_empty() && said != "unknown").then_some(said)
}

/// Exact frame count of a made file (reads the packets, decodes nothing).
pub fn count_frames(t: &Tools, file: &Path) -> Result<u64, String> {
    let out = command(&t.ffprobe).args(["-v", "error", "-count_packets", "-select_streams", "v:0", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0"]).arg(file).output().map_err(|e| e.to_string())?;
    String::from_utf8_lossy(&out.stdout).trim().trim_end_matches(',').parse().map_err(|_| "Couldn't count the frames".into())
}

/// Samples a second read for the waveform: plenty for a timeline a few thousand pixels wide.
const WAVE_RATE: u32 = 4000;

/// How many peaks a waveform keeps: about 50 a second, between 512 and 8192.
pub fn wave_buckets(seconds: f64) -> usize {
    ((seconds * 50.0) as usize).clamp(512, 8192)
}

/// The loudest sample in each bucket, mapped to 0–255 (square root, so
/// quiet dialogue still shows). Buckets split the samples evenly.
pub fn peaks_of(samples: &[i16], buckets: usize) -> Vec<u8> {
    let mut out = vec![0u8; buckets];
    if samples.is_empty() || buckets == 0 {
        return out;
    }
    for (i, v) in samples.iter().enumerate() {
        let b = i * buckets / samples.len();
        let level = ((v.unsigned_abs() as f64 / 32768.0).sqrt() * 255.0).round().min(255.0) as u8;
        if level > out[b] {
            out[b] = level;
        }
    }
    out
}

/// The sound's waveform: `buckets` peaks across the whole file (wave.bin).
pub fn wave(t: &Tools, file: &Path, buckets: usize) -> Result<Vec<u8>, String> {
    let rate = WAVE_RATE.to_string();
    let out = command(&t.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-i"])
        .arg(file)
        .args(["-map", "0:a:0", "-vn", "-ac", "1", "-ar", &rate, "-f", "s16le", "-"])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(first_line(&out.stderr, "ffmpeg couldn't read the sound."));
    }
    let samples: Vec<i16> = out.stdout.chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect();
    if samples.is_empty() {
        return Err("No sound to draw.".into());
    }
    Ok(peaks_of(&samples, buckets))
}

fn first_line(stderr: &[u8], fallback: &str) -> String {
    let text = String::from_utf8_lossy(stderr);
    text.lines().rev().find(|l| !l.trim().is_empty()).map(|l| l.trim().chars().take(300).collect()).unwrap_or_else(|| fallback.to_string())
}

/// The ffmpeg running now, so quitting the app stops it.
pub static RUNNING: AtomicU32 = AtomicU32::new(0);

pub fn stop_running() {
    let pid = RUNNING.swap(0, Ordering::SeqCst);
    if pid == 0 {
        return;
    }
    #[cfg(windows)]
    let _ = command(Path::new("taskkill")).args(["/PID", &pid.to_string(), "/F"]).status();
    #[cfg(not(windows))]
    let _ = Command::new("kill").arg(pid.to_string()).status();
}

/// Run ffmpeg with `-progress`, calling `on_frame` with each frame count it reports.
pub fn run(t: &Tools, args: &[String], mut on_frame: impl FnMut(u64)) -> Result<(), String> {
    let mut c = command(&t.ffmpeg);
    c.args(["-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-y"]).args(args);
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| format!("Couldn't start ffmpeg: {e}"))?;
    RUNNING.store(child.id(), Ordering::SeqCst);
    let stderr = child.stderr.take().unwrap();
    let err = std::thread::spawn(move || {
        let mut s = Vec::new();
        let _ = std::io::Read::read_to_end(&mut BufReader::new(stderr), &mut s);
        s
    });
    for line in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
        if let Some(n) = line.strip_prefix("frame=").and_then(|n| n.trim().parse().ok()) {
            on_frame(n);
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    RUNNING.store(0, Ordering::SeqCst);
    let stderr = err.join().unwrap_or_default();
    if status.success() {
        Ok(())
    } else {
        Err(first_line(&stderr, "ffmpeg stopped before the review copy was finished."))
    }
}
