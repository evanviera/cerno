import type { MediaItem, MediaMeta, Shot } from "../types";
import type { Note, ReviewState } from "./state";
import { framesToTimecode, isDropFrameRate, nominal, parseTimecode, sameMoment } from "./timecode.js";

// Notes as timeline markers, one file for each cut: a tab-separated list for
// Avid, an EDL for Resolve, and a Final Cut 7 XML for Premiere (it has no
// marker import of its own, but reads markers on a sequence in one).

export type Editor = "avid" | "premiere" | "resolve";
export const EDITORS: { id: Editor; name: string; ext: string }[] = [
  { id: "avid", name: "Avid", ext: "txt" },
  { id: "premiere", name: "Premiere", ext: "xml" },
  { id: "resolve", name: "Resolve", ext: "edl" }
];

/** A cut, and the notes that become its markers. */
export interface MarkerCut {
  shot: Shot;
  item: MediaItem;
  meta: MediaMeta;
  notes: { note: Note; frame: number; frameEnd?: number; /** The earlier version it was left on. */ from?: string }[];
}

export interface Marker {
  /** 0-based, from the start of the cut. */
  frame: number;
  /** Frames it covers; 1 for a single frame. */
  length: number;
  name: string;
  text: string;
  /** The text already says who said what: several people's notes share the frame. */
  signed: boolean;
  done: boolean;
}

/** One version's notes, and with `carry` the open ones left on earlier versions, at the same moment in this one. Null: it has no timeline to mark. */
export function cutFor(shot: Shot, item: MediaItem, state: ReviewState, metas: Record<string, MediaMeta>, opts: { resolved: boolean; carry: boolean }): MarkerCut | null {
  const meta = metas[item.id];
  if (!item.id || !meta || meta.kind === "image") return null;
  const inside = (f: number) => Math.max(0, Math.min(meta.frames - 1, f));
  const notes: MarkerCut["notes"] = (state.notes.get(item.id) ?? [])
    .filter((n) => opts.resolved || !n.resolved)
    .map((note) => ({ note, frame: inside(note.frame), frameEnd: note.frameEnd === undefined ? undefined : inside(note.frameEnd) }));
  for (const v of opts.carry ? shot.versions.slice(0, shot.versions.indexOf(item)) : []) {
    const from = metas[v.id];
    if (!v.id || !from) continue;
    for (const note of state.notes.get(v.id) ?? []) {
      if (note.resolved) continue;
      const at = (f: number) => inside(sameMoment(f, from.fps, meta.fps));
      notes.push({ note, frame: at(note.frame), frameEnd: note.frameEnd === undefined ? undefined : at(note.frameEnd), from: v.label });
    }
  }
  return { shot, item, meta, notes };
}

const said = ({ note, from }: MarkerCut["notes"][number]) =>
  [note.text.trim() || "Drawing", note.text.trim() && note.drawing.length ? "(drawing in Cerno)" : "", from ? `(from ${from})` : "", note.resolved ? "(resolved)" : "", ...note.replies.map((r) => `/ ${r.name}: ${r.text.trim()}`)].filter(Boolean).join(" ");

/** The cut's markers in order. An editing app keeps one marker on a frame, so notes on the same frame share one. */
export function markersOf(cut: MarkerCut): Marker[] {
  const at = new Map<number, MarkerCut["notes"]>();
  for (const n of [...cut.notes].sort((a, b) => a.frame - b.frame || a.note.at - b.note.at)) at.set(n.frame, [...(at.get(n.frame) ?? []), n]);
  return [...at].map(([frame, notes]) => ({
    frame,
    length: Math.max(1, ...notes.map((n) => (n.frameEnd === undefined ? 1 : n.frameEnd - frame + 1))),
    name: [...new Set(notes.map((n) => n.note.name))].join(", "),
    text: notes.length === 1 ? said(notes[0]) : notes.map((n) => `${n.note.name}: ${said(n)}`).join(" / "),
    signed: notes.length > 1,
    done: notes.every((n) => n.note.resolved)
  }));
}

const PLAIN: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "...", "•": "-", "→": "->", ß: "ss", æ: "ae", Æ: "AE", ø: "o", Ø: "O", œ: "oe", Œ: "OE", ł: "l", Ł: "L", đ: "d", Đ: "D", ı: "i" };

/**
 * One line of the plainest letters there are. Resolve reads an EDL as ASCII, and
 * Avid's text import garbles accents, so é is written e. Other scripts stay as they are.
 */
export const plainLine = (s: string) =>
  s
    .replace(/[^\x20-\x7e]/g, (c) => PLAIN[c] ?? c)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/[\s\x00-\x1f\x7f]+/g, " ")
    .trim();

interface Clock {
  start: number;
  drop: boolean;
  tc: (frame: number) => string;
}

/** `start`: the timecode the editor's timeline starts at. Drop-frame is said with a semicolon. */
export function clockOf(meta: MediaMeta, start: string): Clock {
  const drop = start.includes(";") && isDropFrameRate(meta.fps);
  const base = parseTimecode(start, meta.fps, drop) ?? 0;
  return { start: base, drop, tc: (f) => framesToTimecode(base + f, meta.fps, drop) };
}

/** Name, timecode, track, color, comment and length, with tabs between. */
export function avidMarkers(cut: MarkerCut, start: string): string {
  const { tc } = clockOf(cut.meta, start);
  const all = markersOf(cut);
  return all
    .map((m, i) => {
      // Avid can refuse a file whose markers overlap: a range stops before the next one, and says where it really ends.
      const room = (all[i + 1]?.frame ?? Infinity) - m.frame;
      const text = m.length > room ? `${m.text} (until ${tc(m.frame + m.length - 1)})` : m.text;
      return [plainLine(m.name), tc(m.frame), "V1", m.done ? "green" : "red", plainLine(text), Math.min(m.length, room)].join("\t") + "\n";
    })
    .join("");
}

/** An EDL the way Resolve writes its own timeline markers. The note goes in the name, which is what Resolve reads back. */
export function resolveMarkers(cut: MarkerCut, title: string, start: string): string {
  const { tc, drop } = clockOf(cut.meta, start);
  const clean = (s: string) => plainLine(s).replace(/\|/g, "/");
  const events = markersOf(cut).map((m, i) => {
    const [a, b] = [tc(m.frame), tc(m.frame + 1)];
    return `${String(i + 1).padStart(3, "0")}  001      V     C        ${a} ${b} ${a} ${b}  \n |C:ResolveColor${m.done ? "Green" : "Blue"} |M:${clean(m.signed ? m.text : `${m.name}: ${m.text}`)} |D:${m.length}\n\n`;
  });
  return `TITLE: ${clean(title)}\nFCM: ${drop ? "" : "NON-"}DROP FRAME\n\n${events.join("")}`;
}

const xml = (s: string) =>
  s
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/** "/Volumes/My Drive/cut.mov" or "C:\\cuts\\cut.mov", the way Premiere writes it. */
export const fileUrl = (path: string) =>
  "file://localhost/" +
  path
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("/")
    .map((p) => encodeURIComponent(p))
    .join("/");

/** A sequence with the cut on it and its markers, from the file at `path`. */
export function premiereMarkers(cut: MarkerCut, title: string, start: string, path: string): string {
  const { meta } = cut;
  const clock = clockOf(meta, start);
  const rate = `<rate><timebase>${nominal(meta.fps)}</timebase><ntsc>${meta.fps[1] === 1001 ? "TRUE" : "FALSE"}</ntsc></rate>`;
  const code = `<timecode>${rate}<string>${clock.tc(0)}</string><frame>${clock.start}</frame><displayformat>${clock.drop ? "DF" : "NDF"}</displayformat></timecode>`;
  const size = `<samplecharacteristics>${rate}<width>${meta.width}</width><height>${meta.height}</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics>`;
  const clip = xml(path.split(/[\\/]/).pop() ?? title);
  const markers = markersOf(cut).map((m) => `    <marker><name>${xml(m.name)}</name><comment>${xml(m.text)}</comment><in>${m.frame}</in><out>${m.length > 1 ? m.frame + m.length : -1}</out></marker>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
  <sequence id="cerno-notes">
    <name>${xml(title)}</name>
    <duration>${meta.frames}</duration>
    ${rate}
    ${code}
    <media><video>
      <format>${size}</format>
      <track><clipitem id="cerno-cut">
        <name>${clip}</name><enabled>TRUE</enabled><duration>${meta.frames}</duration>${rate}
        <start>0</start><end>${meta.frames}</end><in>0</in><out>${meta.frames}</out>
        <file id="cerno-file"><name>${clip}</name><pathurl>${xml(fileUrl(path))}</pathurl>${rate}<duration>${meta.frames}</duration>
          <media><video>${size}</video></media>
        </file>
      </clipitem></track>
    </video></media>
${markers.join("")}  </sequence>
</xmeml>
`;
}
