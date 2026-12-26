import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";

// Where Cerno keeps things inside a review folder. A visible folder, not a
// dot-folder: some Drive setups sync dot-folders badly (Atrium learned this).
// Each computer writes only its own notes and people files; project.json is
// written once, when someone sets the folder up, and after that only its name changes.

export const DATA_DIR = "cerno-data";
export const FORMAT_VERSION = 8;

export const paths = {
  project: `${DATA_DIR}/project.json`,
  agents: `${DATA_DIR}/AGENTS.md`,
  media: (id: string, file: string) => `${DATA_DIR}/media/${id}/${file}`,
  notes: (device: string) => `${DATA_DIR}/notes/${device.slice(0, 16)}.jsonl`,
  clientNotes: (share: string) => `${DATA_DIR}/notes/client-${share}.jsonl`,
  /** The link a notes file came through, if it's a client's. */
  clientLink: (path: string) => /\/client-([A-Za-z0-9_-]{16})\.jsonl$/.exec(path)?.[1] ?? null
};

export const PROXY_FILES = { review: "review.mp4", scrub: "scrub.mp4", wave: "wave.bin", poster: "poster.jpg", strip: "strip.jpg", still: "still.jpg", meta: "meta.json" } as const;

export interface ProjectFile {
  format: number;
  /** Stable id: links (cerno://) and the Forme pairing card use it. */
  id: string;
  name: string;
  /** Key for the project's live room. Anyone with the folder can join a session. */
  live: string;
  createdAt: number;
  /** Who set the folder up (format 7), to help teammates recognize it. */
  createdBy?: string;
}

export function newProject(name: string, by = ""): ProjectFile {
  return { format: FORMAT_VERSION, id: `project_${bytesToHex(randomBytes(8))}`, name, live: bytesToHex(randomBytes(32)), createdAt: Date.now(), ...(by && { createdBy: by }) };
}

export function parseProject(text: string | null): ProjectFile | null {
  if (!text) return null;
  try {
    const p = JSON.parse(text) as ProjectFile;
    if (typeof p.id !== "string" || !/^[0-9a-f]{64}$/.test(p.live)) return null;
    return p;
  } catch {
    return null;
  }
}

export function folderName(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

export const AGENTS_MD = `# cerno-data: notes for AI agents

This folder belongs to Cerno, a review app for shots and versions (Forme suite).
The media next to it (movies, stills, image sequences) is the team's own and is
never modified. Format version ${FORMAT_VERSION}.

## Layout

- \`project.json\`: { format, id, name, live, createdAt, createdBy? }. Written when someone sets the folder up; after that only
  \`name\` changes, when someone renames the project for the team. \`live\` is a secret key for live sessions; don't copy it anywhere.
- \`media/<id>/\`: review proxies made by the computer that added the file.
  \`<id>\` is a content id: 16 hex chars of xxh3 over the file size, the first MiB and the last MiB
  (sequences: over the frame count and the first and last frames). Renamed or moved files keep it.
  A file that has another's id but isn't the same all the way through (\`source.hash\`) gets its own: 16 hex of
  xxh3 over "cerno-split:<that id>:<its full hash>".
  - \`meta.json\`: { format, id, kind, frames, fps: [num, den], width, height, timecode?, hasAudio, audio?, scrub?, wave?, codec,
    source: { name, size, path, mtime?, hash? }, encoder, app, madeAt }. \`hash\` is 32 hex of xxh3-128 over the whole
    source (sequences: over each frame's size and bytes, in order).
  - \`review.mp4\`: H.264, up to 1920 px wide, source frame rate, GOP 12, no B-frames, AAC audio.
  - \`scrub.mp4\`: 640 px wide (384 for items over 20 minutes), every frame a keyframe, no audio, the same frames as
    review.mp4. Copies made by 0.1.1 have none for items over 20 minutes (\`scrub: false\`) until a computer adds one.
  - \`audio.m4a\`: the sound on its own (\`audio: "audio.m4a"\`), for streaming long items.
  - \`wave.bin\`: the sound's waveform (\`wave: true\`): one byte per bucket, 0–255 (square-rooted peak level),
    buckets spread evenly over the item (50 a second, 512 to 8192 of them).
  - \`poster.jpg\`, \`strip.jpg\` (20 frames side by side), \`still.jpg\` for stills.
  - \`claim-<device>.json\`: { device, name, at } while a computer is making the proxy (stale after 3 minutes).
- \`notes/<device>.jsonl\`: one computer's events, one JSON object per line, append only.
  Only that computer writes it. \`notes/client-<share>.jsonl\`: notes from a client link, copied in by the
  computer that made the link.

## Events

Every line: { v: 1, id, by, name, at, kind, ...fields, sig }.
\`id\` = first 32 hex of sha256 of JSON.stringify([v, by, name, at, kind, media, frame, frameEnd, text,
drawing, target, status, list, share, client, email]) with missing fields as null. \`by\` is the author's
Ed25519 public key (hex) and \`sig\` its signature of the id bytes. Lines that fail are ignored.

Kinds: note { media, frame, frameEnd?, text, drawing? }, reply { target, text }, edit { target, text?, drawing? },
delete { target }, resolve { target }, reopen { target }, status { media, status: review|changes|approved },
list { list: { id, name, items, was?: { name, items } } } (a review list, whole, in order; an item is a media id, or
"path:<file in the folder>" for a file that has no id yet; \`was\` is the list its author saw, so two people's changes
at once both count), unlist { target }, share { share }, unshare { target },
group { list: { id: shot key, name, items: [media ids and "name:<trail>"] } } (these files, and later ones with those
names, belong to that shot; an empty id puts them back to automatic), number { media, text: "12" } (a version's number
set by hand; empty text for the file's own), profile { email? } (name is the event's name).

Cerno works out versions from names, folders and running times; group and number events are people's corrections and win.
Files are never renamed or moved for it. A trail is "<folder scope>/<name words>|<scene or reel words>".

Frames are 0-based indexes into the proxy (the source's frames, in order). Drawings are strokes
{ tool: pen|arrow|line|rect|ellipse|text, color, width, points: [[x, y]...], text? } with x and y from 0 to 1
across the frame and width as a fraction of its height. Only an author's own edit or delete counts.
An "@Name" in a note's or reply's text mentions that person (a full name or its first word); it's only text.

To add a note as an agent you would need your own key; it's simpler to ask a person to add it in Cerno.
`;
