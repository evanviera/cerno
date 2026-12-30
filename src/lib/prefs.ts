// Personal settings: stay on this computer (localStorage), never in the folder.

import type { Order } from "./browse";
import type { Editor } from "./markers";

export type Theme = "dark" | "graphite" | "storm" | "ash" | "fog" | "light";
export const THEMES: { id: Theme; name: string }[] = [
  { id: "dark", name: "Dark" },
  { id: "graphite", name: "Graphite" },
  { id: "storm", name: "Storm" },
  { id: "ash", name: "Ash" },
  { id: "fog", name: "Fog" },
  { id: "light", name: "Light" }
];

export interface Prefs {
  theme: Theme;
  quiet: boolean;
  /** How long a drawing stays on screen after its frame, in frames; HOLD_NEXT (-1): until the next drawing. */
  hold: number;
  /** Show faint drawings from nearby frames while drawing. */
  ghost: boolean;
  /** How many drawings on each side show as ghosts. */
  ghostCount: number;
  /** Show notes from earlier versions faded on the newest one. */
  carryNotes: boolean;
  notesWidth: number;
  listWidth: number;
  showNotes: boolean;
  showList: boolean;
  penColor: string;
  penWidth: number;
  muted: boolean;
  /** All files: by folder, newest first, or by name. */
  order: Order;
  /** A file's versions share its row in the list, or each has its own. */
  groupVersions: boolean;
  /** Guides over the frame: a matte at this shape (2.39 for 2.39:1), or none. */
  matte: number | null;
  /** How dark the matte bars are, 0–1. */
  matteOpacity: number;
  /** Rule of thirds, title/action safe, and a center cross. */
  guideThirds: boolean;
  guideSafe: boolean;
  guideCenter: boolean;
  /** Playing on past the end of an item goes on to the next one in the list. */
  playAll: boolean;
  /** The sound's waveform under the timeline. */
  waveform: boolean;
  /** A system notification when a note @mentions you. */
  notifyMentions: boolean;
  /** The editing app notes were last saved for as markers. */
  editor: Editor;
}

const DEFAULTS: Prefs = {
  theme: "dark",
  quiet: false,
  hold: 0,
  ghost: true,
  ghostCount: 1,
  carryNotes: true,
  notesWidth: 320,
  listWidth: 248,
  showNotes: true,
  showList: true,
  penColor: "#ff5a4f",
  penWidth: 0.006,
  muted: false,
  order: "folder",
  groupVersions: true,
  matte: null,
  matteOpacity: 0.85,
  guideThirds: false,
  guideSafe: false,
  guideCenter: false,
  playAll: false,
  waveform: true,
  notifyMentions: true,
  editor: "avid"
};

/** Panel widths: default, narrowest, widest. */
export const PANEL = { list: { def: DEFAULTS.listWidth, min: 180, max: 520 }, notes: { def: DEFAULTS.notesWidth, min: 260, max: 640 } } as const;

const KEY = "cerno:prefs";

export function loadPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePrefs(p: Prefs) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

export function applyLook(p: Pick<Prefs, "theme" | "quiet">) {
  const root = document.documentElement;
  root.dataset.theme = p.theme;
  if (p.quiet) root.dataset.quiet = "true";
  else delete root.dataset.quiet;
}

/** Read marks: the newest note time you've seen per version. */
const READ = "cerno:read";
export function readMarks(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(READ) ?? "{}");
  } catch {
    return {};
  }
}
export function markRead(media: string, at: number) {
  const m = readMarks();
  if ((m[media] ?? 0) >= at) return;
  m[media] = at;
  localStorage.setItem(READ, JSON.stringify(m));
}

/** Drawing colors (user content, not UI colors). */
// brand-ignore: annotation colors are content
export const PEN_COLORS = ["#ff5a4f", "#ffb340", "#ffe14d", "#4fd18b", "#4fb6ff", "#b48cff", "#ffffff", "#111111"];
export const PEN_WIDTHS = [0.003, 0.006, 0.012];
