#!/usr/bin/env node
// Puts the LGPL ffmpeg and ffprobe that ship inside Cerno into
// src-tauri/binaries/<name>-<target triple>, where Tauri bundles them next to
// the app (tauri.conf.json bundle.externalBin). Runs before release builds
// (beforeBuildCommand). Nothing to do if they're already there.
//   macOS: built from source by scripts/build-ffmpeg-mac.sh (cached)
//   Windows: BtbN's LGPL build of FFmpeg 8.1 (or their newest release branch)
//   Linux: copies the ffmpeg on the PATH (development builds only)
// Licence notes: THIRD-PARTY-NOTICES.md.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const bin = join(root, "src-tauri", "binaries");
const triple = process.env.TAURI_ENV_TARGET_TRIPLE || /host: (\S+)/.exec(execFileSync("rustc", ["-vV"], { encoding: "utf8" }))[1];
const ext = triple.includes("windows") ? ".exe" : "";
const target = (name) => join(bin, `${name}-${triple}${ext}`);
const ready = (name) => existsSync(target(name)) && statSync(target(name)).size > 0;

if (ready("ffmpeg") && ready("ffprobe")) {
  // Still check it: a copy left by an older build may not do what this one needs.
  try {
    checkShipped(target("ffmpeg"));
    console.log(`ffmpeg for ${triple} is already in src-tauri/binaries.`);
    process.exit(0);
  } catch (e) {
    console.warn(`The ffmpeg in src-tauri/binaries won't do (${e.message.split("\n")[0]}); getting a new one.`);
    for (const n of ["ffmpeg", "ffprobe"]) rmSync(target(n), { force: true });
  }
}
/** BtbN's LGPL build of an FFmpeg release branch (8.1 if it's still there,
 *  else the newest branch they publish; their "latest" release rolls). */
async function windowsZip() {
  const base = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/";
  const prefer = "ffmpeg-n8.1-latest-win64-lgpl-8.1.zip";
  try {
    const headers = { "user-agent": "cerno-build", accept: "application/vnd.github+json" };
    if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const res = await fetch("https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest", { headers });
    const names = ((await res.json()).assets ?? []).map((a) => a.name);
    if (names.includes(prefer)) return base + prefer;
    const branches = names
      .map((n) => /^ffmpeg-n(\d+)\.(\d+)-latest-win64-lgpl-\1\.\2\.zip$/.exec(n))
      .filter(Boolean)
      .sort((x, y) => y[1] - x[1] || y[2] - x[2]);
    if (branches.length) return base + branches[0][0];
  } catch (e) {
    console.warn(`Couldn't list BtbN's builds (${e}); trying ${prefer}.`);
  }
  return base + prefer;
}

mkdirSync(bin, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "cerno-ffmpeg-"));
try {
  if (triple.includes("apple-darwin")) {
    execFileSync("bash", [join(root, "scripts", "build-ffmpeg-mac.sh"), work], { stdio: "inherit" });
  } else if (triple.includes("windows")) {
    const zip = join(work, "ffmpeg.zip");
    const url = await windowsZip();
    console.log(`Downloading ${url}`);
    execFileSync("curl", ["-fsSL", "-o", zip, url], { stdio: "inherit" });
    // Windows' own bsdtar reads zip files; Git's GNU tar (often first on the PATH) doesn't.
    const tar = join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
    execFileSync(existsSync(tar) ? tar : "tar", ["-xf", zip, "-C", work], { stdio: "inherit" });
    const dir = readdirSync(work).find((d) => d.startsWith("ffmpeg-"));
    for (const n of ["ffmpeg", "ffprobe"]) copyFileSync(join(work, dir, "bin", `${n}.exe`), join(work, `${n}.exe`));
  } else {
    for (const n of ["ffmpeg", "ffprobe"]) copyFileSync(execFileSync("which", [n], { encoding: "utf8" }).trim(), join(work, n));
  }
  for (const n of ["ffmpeg", "ffprobe"]) {
    copyFileSync(join(work, `${n}${ext}`), target(n));
    if (!ext) chmodSync(target(n), 0o755);
    const v = execFileSync(target(n), ["-hide_banner", "-version"], { encoding: "utf8" }).split("\n")[0];
    if (/--enable-gpl|--enable-nonfree/.test(execFileSync(target(n), ["-hide_banner", "-buildconf"], { encoding: "utf8" })) && !triple.includes("linux")) {
      throw new Error(`${n} was built with GPL or non-free parts; Cerno ships only LGPL ffmpeg.`);
    }
    console.log(`${n}: ${v}`);
  }
  checkShipped(target("ffmpeg"));
} finally {
  rmSync(work, { recursive: true, force: true });
}

/**
 * The app's own steps, run on the binary it ships. 0.1.0 shipped an ffmpeg
 * that couldn't run the app's encoder check (it used lavfi, which the Mac
 * build leaves out), so every file failed to prepare. Fail the build instead.
 */
function checkShipped(ff) {
  const list = (what) => execFileSync(ff, ["-hide_banner", `-${what}`], { encoding: "utf8" });
  const encoders = list("encoders");
  const filters = list("filters");
  const muxers = list("muxers");
  const bsfs = list("bsfs");
  const missing = [
    ...["aac", "mjpeg", "pcm_s16le"].filter((e) => !encoders.includes(` ${e} `)),
    ...["scale", "split", "setpts", "setsar", "hstack", "format", "aresample"].filter((f) => !filters.includes(` ${f} `)),
    ...["mp4", "image2", "null", "s16le"].filter((m) => !new RegExp(`\\s${m}\\s`).test(muxers)),
    ...["h264_metadata"].filter((b) => !bsfs.split(/\s+/).includes(b))
  ];
  if (missing.length) throw new Error(`The bundled ffmpeg is missing ${missing.join(", ")}, which Cerno needs to make review copies.`);
  // Exactly what ffmpeg::wave does (raw samples out), on a second of sound in.
  const tone = Buffer.alloc(8000 * 2);
  for (let i = 0; i < 8000; i += 1) tone.writeInt16LE(Math.round(8000 * Math.sin(i / 3)), i * 2);
  const raw = execFileSync(
    ff,
    ["-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", "8000", "-ac", "1", "-i", "pipe:0", "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "-"],
    { input: tone }
  );
  if (raw.length < 4000) throw new Error(`The bundled ffmpeg made ${raw.length} bytes of sound for the waveform (expected about 8000).`);
  console.log("ffmpeg: waveform samples");
  // Exactly the scaler options color::convert spells out: a picture in, a movie's color and a JPEG's color out.
  const picture = Buffer.alloc(64 * 64 * 3, 90);
  for (const vf of [
    "in_color_matrix=auto:out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv420p,scale=w=32:h=32:in_color_matrix=bt709:out_color_matrix=bt601:out_range=pc",
    "in_color_matrix=auto:out_color_matrix=bt601:out_range=pc"
  ])
    execFileSync(
      ff,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        "64x64",
        "-r",
        "24",
        "-i",
        "pipe:0",
        "-frames:v",
        "1",
        "-vf",
        `scale=w=64:h=64:flags=bicubic:${vf},format=yuvj420p`,
        "-c:v",
        "mjpeg",
        "-f",
        "null",
        "-"
      ],
      { input: picture, stdio: ["pipe", "inherit", "inherit"] }
    );
  console.log("ffmpeg: color conversion");
  if (triple.includes("apple-darwin") && process.arch === "arm64") {
    // Exactly what ffmpeg::works does: raw frames on stdin into VideoToolbox.
    const frame = Buffer.alloc((320 * 240 * 3) / 2, 128);
    frame.fill(16, 0, 320 * 240);
    execFileSync(
      ff,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "yuv420p",
        "-s",
        "320x240",
        "-r",
        "24",
        "-i",
        "pipe:0",
        "-frames:v",
        "3",
        "-c:v",
        "h264_videotoolbox",
        "-b:v",
        "2000k",
        "-maxrate",
        "3200k",
        "-bufsize",
        "4000k",
        "-allow_sw",
        "1",
        "-profile:v",
        "high",
        "-g",
        "12",
        "-bf",
        "0",
        "-f",
        "null",
        "-"
      ],
      { input: Buffer.concat([frame, frame, frame]), stdio: ["pipe", "inherit", "inherit"] }
    );
    console.log("ffmpeg: VideoToolbox encodes");
  } else if (triple.includes("windows") && !/ h264_(mf|nvenc|qsv|amf) /.test(encoders)) {
    throw new Error("The bundled ffmpeg has no Windows H.264 encoder (Media Foundation, NVENC, Quick Sync or AMF).");
  }
}
