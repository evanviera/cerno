// Personal settings: stay on this computer (localStorage), never in the folder.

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
  /** How long a drawing stays on screen after its frame, in frames. */
  hold: number;
  /** Show faint drawings from nearby frames while drawing. */
  ghost: boolean;
  /** Show notes from earlier versions faded on the newest one. */
  carryNotes: boolean;
  notesWidth: number;
  listWidth: number;
  showNotes: boolean;
  showList: boolean;
  penColor: string;
  penWidth: number;
  muted: boolean;
  /** Shot list: newest activity first, or by name. */
  sort: "name" | "recent";
}

const DEFAULTS: Prefs = {
  theme: "dark",
  quiet: false,
  hold: 0,
  ghost: true,
  carryNotes: true,
  notesWidth: 320,
  listWidth: 248,
  showNotes: true,
  showList: true,
  penColor: "#ff5a4f",
  penWidth: 0.006,
  muted: false,
  sort: "name"
};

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
