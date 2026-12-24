import type { RecentProject } from "./lib/folders";
// Shared shapes. Folder format: docs/format.md (and AGENTS_MD in lib/folder.ts).

/** A media file (or image sequence) found in the review folder. Paths are relative to the folder. */
export interface FileEntry {
  path: string;
  size: number;
  /** Modified time, ms. */
  mtime: number;
  /** False for a cloud placeholder (online-only). Never read in the background. */
  local: boolean;
}

/** A file or folder the person picked to send, as it was then. */
export interface PickedFile {
  /** What it's read by. The same file picked again after it changed has another. */
  id: string;
  path: string;
  name: string;
  size: number;
  /** Modified time, ms. */
  mtime: number;
  /** False when it's online only (or some of a folder is): it downloads as it's sent. */
  local: boolean;
  /** For a folder, how many files are in it. It's read as one zip, "<folder>.zip", of `size` bytes. */
  files?: number;
}

export type MediaKind = "video" | "image" | "sequence";

/** One reviewable thing: a video file, a still, or a numbered image sequence. */
export interface MediaItem {
  /** Content id (lib/ids): same for everyone, survives renames and moves. Empty until hashed. */
  id: string;
  kind: MediaKind;
  /** The files: one, or a sequence's frames in order. */
  paths: string[];
  /** Display name: the file name, or "name.####.png" for a sequence. */
  name: string;
  /** Which shot it belongs to (lib/shots). */
  shot: string;
  /** Version number from the name (v003 is 3), else 1. */
  version: number;
  /** "v003", or "v1" when the name has none. */
  label: string;
  size: number;
  mtime: number;
  local: boolean;
  /** The same file in other folders. */
  copies?: string[];
  /** What later versions of this file are recognized by (lib/versions). */
  trail?: string;
  /** Running time, once it's known. */
  seconds?: number;
  /** Its number as typed ("3", "70.9"); empty when there's none. */
  number?: string;
  /** Its number was set by hand. */
  numbered?: boolean;
  /** Who put it in this shot by hand. */
  fixedBy?: string;
}

export interface Shot {
  key: string;
  /** "sh010_comp", "Master · Reel 01". */
  name: string;
  /** With a part: the name without it, and the part ("Master" and "Reel 01"). */
  base?: string;
  part?: string;
  /** Folder its latest version is in, relative ("" for the top). */
  dir: string;
  /** Oldest first. */
  versions: MediaItem[];
  /** Someone corrected it, or one of its versions, by hand. */
  fixed?: boolean;
}

/** What the proxy maker learned about a source (cerno-data/media/<id>/meta.json). */
export interface MediaMeta {
  format: 1;
  id: string;
  kind: MediaKind;
  /** Frame count (1 for a still). */
  frames: number;
  /** Frame rate as a ratio, e.g. [24000, 1001]. Stills use [24, 1]. */
  fps: [number, number];
  width: number;
  height: number;
  /** Source start timecode ("01:00:00:00"), if it has one. */
  timecode?: string;
  dropFrame?: boolean;
  hasAudio: boolean;
  /** The sound on its own, for streaming long items (copies made since 0.1.1). */
  audio?: string;
  /** False when there's no scrub copy (0.1.1 made none for items over 20 minutes; one is added later). */
  scrub?: boolean;
  /** True when wave.bin holds the sound's waveform (copies made since 0.2.0; older ones get one later). */
  wave?: boolean;
  /** "bt709" once the copies' color is known to be right (since 0.4; older ones are checked, and made again if needed). */
  color?: string;
  /** Source codec as ffprobe names it ("prores", "h264"...). */
  codec?: string;
  /** The file the copies were made from. mtime and hash (xxh3-128 of all of it) are there since 0.4. */
  source: { name: string; size: number; path?: string; mtime?: number; hash?: string };
  /** Which encoder made the proxy, and the app version. */
  encoder: string;
  app: string;
  madeAt: number;
}

/** "not-media": a movie file with no picture (sound only); it's left out of the list. */
export type ProxyState = "waiting" | "claimed" | "making" | "ready" | "failed" | "offline" | "not-media";

export interface ProxyProgress {
  id: string;
  state: ProxyState;
  /** 0–1 while making. */
  pct?: number;
  /** Seconds left while making, once there's enough to tell (worked out in the UI). */
  eta?: number;
  /** Who is making it, when someone else claimed it. */
  by?: string;
  error?: string;
}

/** What the check before listing found (src-tauri/src/check.rs). */
export type Verdict = "ok" | "no-picture" | "unreadable" | "offline" | "missing";

export interface MediaCheck {
  id: string;
  verdict: Verdict;
  reason?: string;
  /** Running time, for telling versions from different things. */
  seconds?: number;
}

/** A job in line for review copies, first first. */
export interface QueuedJob {
  id: string;
  kind: string;
}

/** A file in the folder that can't be reviewed, and why. */
export interface LeftOut {
  item: MediaItem;
  why: "no-picture" | "unreadable" | "failed";
  reason?: string;
}

/** One stroke of a drawing. Coordinates are 0–1 across the frame, so drawings fit any size. */
export interface Stroke {
  tool: "pen" | "arrow" | "line" | "rect" | "ellipse" | "text";
  color: string;
  /** Width as a fraction of the frame's height. */
  width: number;
  /** Pen: every point. Shapes: [start, end]. Text: [where]. */
  points: [number, number][];
  text?: string;
}

/** Device config, kept by the native side (never in the shared folder). */
export interface AppConfig {
  name: string;
  /** Review folders opened on this computer, most recent first. */
  recent: RecentProject[];
  /** Email-code sign-in for share links (lib/account). */
  account?: { email: string; att: unknown; relayKey: string } | null;
  serviceUrl?: string;
}
