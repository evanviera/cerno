#!/usr/bin/env node
// Puts the LGPL ffmpeg and ffprobe that ship inside Cerno into
// src-tauri/binaries/<name>-<target triple>, where Tauri bundles them next to
// the app (tauri.conf.json bundle.externalBin). Runs before release builds
// (beforeBuildCommand). Nothing to do if they're already there.
//   macOS: built from source by scripts/build-ffmpeg-mac.sh (cached)
//   Windows: BtbN's LGPL build of FFmpeg 7.1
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
  console.log(`ffmpeg for ${triple} is already in src-tauri/binaries.`);
  process.exit(0);
}
mkdirSync(bin, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "cerno-ffmpeg-"));
try {
  if (triple.includes("apple-darwin")) {
    execFileSync("bash", [join(root, "scripts", "build-ffmpeg-mac.sh"), work], { stdio: "inherit" });
  } else if (triple.includes("windows")) {
    const zip = join(work, "ffmpeg.zip");
    const url = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n7.1-latest-win64-lgpl-7.1.zip";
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
} finally {
  rmSync(work, { recursive: true, force: true });
}
