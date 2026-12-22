// Test files for a check on real hardware (roadmap, Milestone 0):
//   node scripts/make-hardware-media.mjs <new folder> [ffmpeg]
// LMP010 is 1080p H.264 at 150 Mbit/s, LMP020 six minutes long (so its sound
// is streamed), LMP030 1080p ProRes 4444, LMP040 UHD H.264 at 300 Mbit/s and
// 23.976, LMP050 UHD ProRes 4444, LMP060 a PNG sequence. Every frame has
// the same eight color bars over a moving, noisy half that keeps encoders
// busy; a white band flashes and a beep starts on every 24th frame. The real
// app then measures them: build it with VITE_CERNO_SELFTEST=hardware-<name>
// (src/selftest/hardware.ts). ffmpeg defaults to the one that ships in Cerno.
// Where it can't write ProRes (the Mac's can't), macOS's avconvert does.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Same as in src/selftest/hardware.ts. */
const BARS = [
  [191, 0, 0],
  [0, 191, 0],
  [0, 0, 191],
  [191, 191, 0],
  [0, 191, 191],
  [191, 0, 191],
  [128, 128, 128],
  [235, 180, 140]
];
const LOOP = 24;
const RATE = 48000;

const out = process.argv[2];
const shipped = fileURLToPath(new URL("../src-tauri/binaries/", import.meta.url));
const ff =
  process.argv[3] ??
  readdirSync(shipped)
    .filter((n) => n.startsWith("ffmpeg-"))
    .map((n) => join(shipped, n))[0];
if (!out || existsSync(out) || !ff) throw new Error("Usage: node scripts/make-hardware-media.mjs <a folder that isn't there yet> [ffmpeg]");
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "cerno-hardware-"));

const run = (args) => execFileSync(ff, ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "inherit", "inherit"] });
const encoders = execFileSync(ff, ["-hide_banner", "-encoders"], { encoding: "utf8" });
const h264 = ["h264_videotoolbox", "h264_nvenc", "h264_qsv", "h264_amf", "h264_mf", "libx264"].find((e) => {
  if (!encoders.includes(` ${e} `)) return false;
  try {
    execFileSync(ff, ["-hide_banner", "-loglevel", "quiet", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", "320x240", "-i", "pipe:0", "-frames:v", "1", "-c:v", e, "-f", "null", "-"], {
      input: Buffer.alloc(320 * 240 * 1.5, 128),
      stdio: ["pipe", "ignore", "ignore"]
    });
    return true;
  } catch {
    return false;
  }
});
if (!h264) throw new Error("This ffmpeg has no H.264 encoder that works here.");

/** 24 raw frames, Rec. 709, limited range, 4:2:0. */
function frames(w, h) {
  const yuv = BARS.map(([r, g, b]) => {
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return [16 + (y * 219) / 255, 128 + (((b - y) / 1.8556) * 224) / 255, 128 + (((r - y) / 1.5748) * 224) / 255].map(Math.round);
  });
  const file = join(tmp, `${w}x${h}.yuv`);
  const size = (w * h * 3) / 2;
  const all = Buffer.alloc(size * LOOP);
  const noise = Buffer.alloc(w);
  for (let f = 0; f < LOOP; f += 1) {
    const at = f * size;
    for (let y = 0; y < h; y += 1) {
      const row = at + y * w;
      if (y < h / 2) {
        for (let i = 0; i < 8; i += 1) all.fill(yuv[i][0], row + Math.round((i * w) / 8), row + Math.round(((i + 1) * w) / 8));
      } else if (f === 0 && y < h * 0.6) {
        all.fill(235, row, row + w);
      } else {
        // Fresh noise over a gradient that slides along: nothing for an encoder to predict.
        const seed = (y + f * 4096) * 7919;
        for (let x = 0; x < w; x += 1) noise[x] = 50 + (((x + (f * w) / LOOP) % w) * 90) / w + ((Math.imul(x ^ seed, 2654435761) >>> 27) & 31);
        noise.copy(all, row);
      }
    }
    const chroma = w / 2;
    for (const c of [1, 2]) {
      const plane = at + w * h + (c - 1) * chroma * (h / 2);
      for (let y = 0; y < h / 2; y += 1) {
        const row = plane + y * chroma;
        if (y < h / 4) for (let i = 0; i < 8; i += 1) all.fill(yuv[i][c], row + Math.round((i * chroma) / 8), row + Math.round(((i + 1) * chroma) / 8));
        else all.fill(128, row, row + chroma);
      }
    }
  }
  writeFileSync(file, all);
  return file;
}

/** A 50 ms, 1 kHz beep from the start of every 24th frame. */
function beeps(loops, fps) {
  const file = join(tmp, `${loops}-${fps[0]}.pcm`);
  const every = (LOOP * RATE * fps[1]) / fps[0];
  const all = Buffer.alloc(Math.round(loops * every) * 2);
  for (let k = 0; k < loops; k += 1)
    for (let i = 0; i < RATE / 20; i += 1) all.writeInt16LE(Math.round(16000 * Math.sin((i * 2 * Math.PI * 1000) / RATE + Math.PI / 2)), (Math.round(k * every) + i) * 2);
  writeFileSync(file, all);
  return file;
}

const TAGS = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];
/** Windows' own encoder says nothing in the H.264 itself. */
const SAY = ["-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0"];
function movie(name, w, h, fps, loops, mbit) {
  const file = join(out, name);
  run([
    // On the way in too: ffmpeg 7 and later take untagged frames for Rec. 601 and convert them.
    ...TAGS,
    "-f",
    "rawvideo",
    "-pix_fmt",
    "yuv420p",
    "-s",
    `${w}x${h}`,
    "-r",
    `${fps[0]}/${fps[1]}`,
    "-stream_loop",
    String(loops - 1),
    "-i",
    frames(w, h),
    "-f",
    "s16le",
    "-ar",
    String(RATE),
    "-ac",
    "1",
    "-i",
    beeps(loops, fps),
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    h264,
    "-b:v",
    `${mbit}M`,
    "-maxrate",
    `${mbit * 1.5}M`,
    "-bufsize",
    `${mbit * 2}M`,
    ...TAGS,
    ...SAY,
    "-c:a",
    "pcm_s16le",
    file
  ]);
  return file;
}
function prores(from, name) {
  const file = join(out, name);
  if (encoders.includes(" prores_ks ")) run(["-i", from, "-map", "0", "-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le", ...TAGS, "-c:a", "copy", file]);
  else execFileSync("avconvert", ["--preset", "PresetAppleProRes4444LPCM", "--source", from, "--output", file, "--replace"], { stdio: "inherit" });
}

try {
  const hd = movie("LMP010_v001.mov", 1920, 1080, [24, 1], 12, 150);
  movie("LMP020_v001.mov", 640, 360, [24, 1], 370, 4);
  prores(hd, "LMP030_v001.mov");
  const uhd = movie("LMP040_v001.mov", 3840, 2160, [24000, 1001], 12, 300);
  prores(uhd, "LMP050_v001.mov");
  mkdirSync(join(out, "LMP060_v001"));
  run(["-i", hd, "-frames:v", "48", "-vf", "scale=1920:1080:in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24", join(out, "LMP060_v001", "LMP060_v001.%04d.png")]);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`Made with ${h264}: ${readdirSync(out).join(", ")}`);
