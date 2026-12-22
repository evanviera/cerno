#!/usr/bin/env node
// Makes the browser build's demo project in public/demo/: a few shots with
// versions, as proxies made the same way the app makes them (GOP 12, no
// B-frames; an all-intra scrub proxy; poster; strip; meta.json). Needs ffmpeg
// with libx264 on PATH. Used by `npm run dev:vite` and the e2e tests.
//   node scripts/make-demo-media.mjs [--force]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = new URL("../public/demo/", import.meta.url).pathname;
const force = process.argv.includes("--force");
if (existsSync(join(out, "media", "dd00000000000001", "meta.json")) && !force) {
  console.log("Demo media already made (use --force to remake).");
  process.exit(0);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const W = 960;
const H = 540;
// [relative path, lavfi source, seconds, fps]
const clips = [
  ["sh010/sh010_anim_v001.mov", `mandelbrot=s=${W}x${H}:rate=24:start_scale=3:end_scale=0.6:outer=normalized_iteration_count,hue=s=0.25:b=-0.5`, 5, [24, 1]],
  ["sh010/sh010_anim_v002.mov", `mandelbrot=s=${W}x${H}:rate=24:start_scale=3:end_scale=0.3:outer=normalized_iteration_count:inner=period,hue=s=0.25:b=-0.5`, 5, [24, 1]],
  ["sh010/sh010_anim_v003.mov", `mandelbrot=s=${W}x${H}:rate=24:start_scale=2.5:end_scale=0.2:outer=normalized_iteration_count:inner=mincol,hue=s=0.25:b=-0.5`, 5, [24, 1]],
  ["sh020/sh020_light_v001.mov", `gradients=s=${W}x${H}:r=24000/1001:c0=0x1d2733:c1=0x7a8ea6:c2=0xe3c9a1:n=3:speed=0.02:seed=7`, 4, [24000, 1001]],
  ["sh020/sh020_light_v002.mov", `gradients=s=${W}x${H}:r=24000/1001:c0=0x18202b:c1=0x6f8fb3:c2=0xf0b98a:c3=0x2b3d52:n=4:speed=0.025:seed=7`, 4, [24000, 1001]],
  ["sh030/sh030_fx_v001.mov", `life=s=${W / 4}x${H / 4}:r=24:mold=10:life_color=0xd9d9d9:death_color=0x1c1c1c:mold_color=0x3b5f8f:ratio=0.2:seed=3,scale=${W}:${H}:flags=neighbor`, 4, [24, 1]],
  // Each frame's brightness encodes its number (32 + n*5 % 192): the e2e tests check exact frames with it.
  ["qa/frame_chart_v001.mov", `color=c=black:s=320x180:r=24:d=5,geq=lum='32+mod(N*5\\,192)':cb=128:cr=128`, 5, [24, 1]]
];
const stills = [
  ["concept/key_art_v001.png", `gradients=s=${W}x${H}:c0=0x223040:c1=0xb0a090:n=2:seed=2`],
  ["concept/key_art_v002.png", `gradients=s=${W}x${H}:c0=0x1a2838:c1=0x9fb4c8:c2=0xe8c29a:n=3:seed=5`]
];

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
const idOf = (path) => createHash("sha256").update(`demo:${path}`).digest("hex").slice(0, 16);
const files = [];
const ids = {};
let t = Date.UTC(2026, 11, 14, 15, 0);

for (const [path, src, secs, fps] of clips) {
  const id = idOf(path);
  const dir = join(out, "media", id);
  mkdirSync(dir, { recursive: true });
  const rate = `${fps[0]}/${fps[1]}`;
  const lavfi = src.includes(":d=") ? src : `${src}`;
  ff(["-f", "lavfi", "-t", String(secs), "-i", lavfi, "-f", "lavfi", "-t", String(secs), "-i", "aevalsrc=sin(220*2*PI*t)*(0.1+0.9*abs(sin(1.3*t))*abs(sin(0.37*t+1))):s=48000", "-r", rate,
    "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-g", "12", "-keyint_min", "12", "-sc_threshold", "0", "-bf", "0", "-crf", "16",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", join(dir, "review.mp4")]);
  ff(["-i", join(dir, "review.mp4"), "-an", "-vf", "scale=640:-2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "1", "-bf", "0", "-crf", "24", "-movflags", "+faststart", join(dir, "scrub.mp4")]);
  ff(["-i", join(dir, "review.mp4"), "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", join(dir, "poster.jpg")]);
  const frames = Number(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", join(dir, "review.mp4")]).toString().trim());
  ff(["-i", join(dir, "review.mp4"), "-vf", `select='not(mod(n\\,${Math.max(1, Math.floor(frames / 20))}))',scale=160:-2,tile=20x1`, "-frames:v", "1", "-q:v", "5", join(dir, "strip.jpg")]);
  // The waveform as the app makes it (ffmpeg.rs: peaks_of, wave_buckets).
  const pcm = execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", join(dir, "review.mp4"), "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
  const buckets = Math.min(8192, Math.max(512, Math.floor(secs * 50)));
  const wave = new Uint8Array(buckets);
  samples.forEach((v, i) => {
    const b = Math.floor((i * buckets) / samples.length);
    wave[b] = Math.max(wave[b], Math.min(255, Math.round(Math.sqrt(Math.abs(v) / 32768) * 255)));
  });
  writeFileSync(join(dir, "wave.bin"), wave);
  const size = 40_000_000 + Math.round(Math.random() * 20_000_000);
  const meta = { format: 1, id, kind: "video", frames, fps, width: path.startsWith("qa/") ? 320 : W, height: path.startsWith("qa/") ? 180 : H, timecode: path.startsWith("sh020") ? "01:00:10:00" : "00:00:00:00", hasAudio: true, wave: true, codec: "prores", source: { name: path.split("/").pop(), size, path, mtime: t }, encoder: "libx264 (demo)", app: "demo", madeAt: t };
  writeFileSync(join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  files.push({ path, size, mtime: t, local: true });
  ids[path] = id;
  t += 3 * 3600_000;
  console.log("made", path);
}

for (const [path, src] of stills) {
  const id = idOf(path);
  const dir = join(out, "media", id);
  mkdirSync(dir, { recursive: true });
  ff(["-f", "lavfi", "-i", src, "-frames:v", "1", "-q:v", "2", join(dir, "still.jpg")]);
  ff(["-i", join(dir, "still.jpg"), "-vf", "scale=480:-2", "-q:v", "4", join(dir, "poster.jpg")]);
  const meta = { format: 1, id, kind: "image", frames: 1, fps: [24, 1], width: W, height: H, hasAudio: false, codec: "png", source: { name: path.split("/").pop(), size: 2_400_000, path, mtime: t }, encoder: "demo", app: "demo", madeAt: t };
  writeFileSync(join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  files.push({ path, size: 2_400_000, mtime: t, local: true });
  ids[path] = id;
  t += 3600_000;
  console.log("made", path);
}

// A six-minute cut, listed only with ?scenario=long: the frame chart over and
// over (frame n shows chart frame n % 120), with noise along the top so it's too
// big to arrive in one go, and a tone that climbs 5 Hz a second.
{
  const id = "dd00000000000001";
  const dir = join(out, "media", id);
  mkdirSync(dir, { recursive: true });
  const loop = join(dir, "loop.mp4");
  ff(["-f", "lavfi", "-i", "color=c=black:s=320x180:r=24:d=5,geq=lum='if(lt(Y\\,48)\\,random(1)*200\\,32+mod(N*5\\,192))':cb=128:cr=128",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "12", "-keyint_min", "12", "-sc_threshold", "0", "-bf", "0", "-crf", "30", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", loop]);
  ff(["-f", "lavfi", "-i", "aevalsrc='0.4*sin(2*PI*(300+5*floor(t))*t)':s=48000:d=360", "-ac", "2", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", join(dir, "audio.m4a")]);
  ff(["-stream_loop", "71", "-i", loop, "-i", join(dir, "audio.m4a"), "-map", "0:v", "-map", "1:a", "-c", "copy", "-movflags", "+faststart", join(dir, "review.mp4")]);
  ff(["-i", loop, "-frames:v", "1", "-q:v", "4", join(dir, "poster.jpg")]);
  rmSync(loop);
  const meta = { format: 1, id, kind: "video", frames: 8640, fps: [24, 1], width: 320, height: 180, timecode: "01:00:00:00", hasAudio: true, audio: "audio.m4a", scrub: false, codec: "prores", source: { name: "long_cut_v001.mov", size: 900_000_000, path: "qa/long_cut_v001.mov", mtime: t }, encoder: "libx264 (demo)", app: "demo", madeAt: t };
  writeFileSync(join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  console.log("made qa/long_cut_v001.mov");
}

// A fixed project.json, so two browser windows (the live-session tests) share one project and live room.
const project = { format: 1, id: "project_00000000demo0001", name: "Two Embers shots", live: createHash("sha256").update("cerno demo live room").digest("hex"), createdAt: 1766188800000 };
writeFileSync(join(out, "manifest.json"), JSON.stringify({ name: "Two Embers shots", files, ids, project }, null, 2));
console.log("Demo project ready in public/demo/");
