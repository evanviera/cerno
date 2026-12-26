// Every keyboard command, its default keys, and the person's own changes to
// them (the Keyboard Shortcuts sheet). Components look commands up here
// instead of hard-coding keys. Typing in a text field never triggers these.
//
// A combo is written "Mod+Alt+Shift+K": Mod is ⌘ on a Mac and Ctrl elsewhere.
// Changes are personal: kept in localStorage, never in the review folder.

export type Command =
  | "play"
  | "reverse"
  | "stop"
  | "forward"
  | "prevFrame"
  | "nextFrame"
  | "back10"
  | "ahead10"
  | "start"
  | "end"
  | "markIn"
  | "markOut"
  | "clearLoop"
  | "toggleLoop"
  | "prevVersion"
  | "nextVersion"
  | "prevShot"
  | "nextShot"
  | "prevNote"
  | "nextNote"
  | "draw"
  | "note"
  | "compare"
  | "approve"
  | "addToList"
  | "mute"
  | "speed1"
  | "speed2"
  | "speedHalf"
  | "toggleNotes"
  | "toggleList"
  | "undoStroke"
  | "redoStroke"
  | "eraser"
  | "moveTool"
  | "arrowTool"
  | "boxTool"
  | "circleTool"
  | "textTool"
  | "laser"
  | "zoomIn"
  | "zoomOut"
  | "zoomFit"
  | "zoomActual"
  | "fullScreen"
  | "leave"
  | "jump"
  | "guides"
  | "playAll"
  | "help";

export interface CommandInfo {
  id: Command;
  label: string;
  keys: string[];
  group: "Playback" | "Move" | "Review" | "Draw" | "View";
  /** Always these keys (Esc backs out of everything). */
  fixed?: boolean;
}

export const COMMANDS: CommandInfo[] = [
  { id: "play", label: "Play / pause", keys: ["Space"], group: "Playback" },
  { id: "reverse", label: "Play backward (tap again for faster)", keys: ["J"], group: "Playback" },
  { id: "stop", label: "Pause", keys: ["K"], group: "Playback" },
  { id: "forward", label: "Play forward (tap again for faster)", keys: ["L"], group: "Playback" },
  { id: "speedHalf", label: "Half speed", keys: ["1"], group: "Playback" },
  { id: "speed1", label: "Normal speed", keys: ["2"], group: "Playback" },
  { id: "speed2", label: "Double speed", keys: ["3"], group: "Playback" },
  { id: "mute", label: "Mute", keys: ["M"], group: "Playback" },
  { id: "toggleLoop", label: "Loop on / off", keys: ["Shift+L"], group: "Playback" },
  { id: "playAll", label: "Play the list through, one after another", keys: ["Shift+P"], group: "Playback" },
  { id: "prevFrame", label: "Back one frame", keys: ["ArrowLeft", ","], group: "Move" },
  { id: "nextFrame", label: "Ahead one frame", keys: ["ArrowRight", "."], group: "Move" },
  { id: "back10", label: "Back ten frames", keys: ["Shift+ArrowLeft"], group: "Move" },
  { id: "ahead10", label: "Ahead ten frames", keys: ["Shift+ArrowRight"], group: "Move" },
  { id: "start", label: "First frame", keys: ["Home"], group: "Move" },
  { id: "end", label: "Last frame", keys: ["End"], group: "Move" },
  { id: "markIn", label: "Loop from here", keys: ["I"], group: "Move" },
  { id: "markOut", label: "Loop to here", keys: ["O"], group: "Move" },
  { id: "clearLoop", label: "Clear loop range", keys: ["Alt+X"], group: "Move" },
  { id: "jump", label: "Go to a frame or timecode", keys: ["G"], group: "Move" },
  { id: "prevNote", label: "Previous note", keys: ["Shift+ArrowUp"], group: "Move" },
  { id: "nextNote", label: "Next note", keys: ["Shift+ArrowDown"], group: "Move" },
  { id: "prevVersion", label: "Previous version", keys: ["["], group: "Review" },
  { id: "nextVersion", label: "Next version", keys: ["]"], group: "Review" },
  { id: "prevShot", label: "Previous file", keys: ["ArrowUp"], group: "Review" },
  { id: "nextShot", label: "Next file", keys: ["ArrowDown"], group: "Review" },
  { id: "note", label: "Write a note on this frame", keys: ["N"], group: "Review" },
  { id: "approve", label: "Approve this version", keys: ["Shift+A"], group: "Review" },
  { id: "addToList", label: "Add to a review list", keys: ["A"], group: "Review" },
  { id: "draw", label: "Draw on the frame", keys: ["D"], group: "Draw" },
  { id: "eraser", label: "Eraser", keys: ["E"], group: "Draw" },
  { id: "moveTool", label: "Move or restyle a stroke", keys: ["V"], group: "Draw" },
  { id: "arrowTool", label: "Arrow", keys: [], group: "Draw" },
  { id: "boxTool", label: "Box", keys: [], group: "Draw" },
  { id: "circleTool", label: "Circle", keys: [], group: "Draw" },
  { id: "textTool", label: "Text", keys: [], group: "Draw" },
  { id: "laser", label: "Laser pointer", keys: [], group: "Draw" },
  { id: "undoStroke", label: "Undo", keys: ["Mod+Z"], group: "Draw" },
  { id: "redoStroke", label: "Redo", keys: ["Mod+Shift+Z"], group: "Draw" },
  { id: "compare", label: "Compare versions", keys: ["C"], group: "View" },
  { id: "zoomIn", label: "Zoom in", keys: ["="], group: "View" },
  { id: "zoomOut", label: "Zoom out", keys: ["-"], group: "View" },
  { id: "zoomFit", label: "Fit the frame to the window", keys: ["Z"], group: "View" },
  { id: "zoomActual", label: "Actual size (100%)", keys: ["Shift+Z"], group: "View" },
  { id: "guides", label: "Guides on / off", keys: ["Shift+G"], group: "View" },
  { id: "fullScreen", label: "Full screen", keys: ["F"], group: "View" },
  { id: "leave", label: "Leave full screen", keys: ["Escape"], group: "View", fixed: true },
  { id: "toggleList", label: "Show or hide files", keys: ["Mod+1"], group: "View" },
  { id: "toggleNotes", label: "Show or hide notes", keys: ["Mod+2"], group: "View" },
  { id: "help", label: "Keyboard shortcuts", keys: ["?"], group: "View" }
];

const BY_ID = new Map(COMMANDS.map((c) => [c.id, c]));

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// ---- The person's changes ----

const STORE = "cerno:keys";
type Overrides = Partial<Record<Command, string[]>>;

function load(): Overrides {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "{}") as Record<string, unknown>;
    const ok = Object.entries(v ?? {}).filter(([id, keys]) => BY_ID.has(id as Command) && Array.isArray(keys) && keys.every((k) => typeof k === "string"));
    return Object.fromEntries(ok) as Overrides;
  } catch {
    return {};
  }
}

let overrides: Overrides = load();
let byCombo: Map<string, Command> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function changed() {
  byCombo = null;
  version += 1;
  try {
    localStorage.setItem(STORE, JSON.stringify(overrides));
  } catch {
    // private browsing: the change lasts until the window closes
  }
  listeners.forEach((f) => f());
}

/** For useSyncExternalStore: re-render key hints when the keys change. */
export function onKeysChanged(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}
export const keysVersion = () => version;

export const keysFor = (id: Command): string[] => overrides[id] ?? BY_ID.get(id)?.keys ?? [];
export const isChanged = (id: Command): boolean => id in overrides;
export const anyChanged = (): boolean => Object.keys(overrides).length > 0;
export const labelOf = (id: Command): string => BY_ID.get(id)?.label ?? id;

function put(id: Command, keys: string[]) {
  const def = BY_ID.get(id)?.keys ?? [];
  if (keys.length === def.length && keys.every((k, i) => k === def[i])) delete overrides[id];
  else overrides[id] = keys;
}

/** Take these keys away from every other command. Returns the ones that lost a key. */
function takeFrom(id: Command, keys: string[]): Command[] {
  const lost: Command[] = [];
  for (const c of COMMANDS) {
    if (c.id === id) continue;
    const had = keysFor(c.id);
    const left = had.filter((k) => !keys.includes(k));
    if (left.length === had.length) continue;
    lost.push(c.id);
    put(c.id, left);
  }
  return lost;
}

/** Give a command these keys. A key another command had moves here; those commands are returned. */
export function setKeys(id: Command, keys: string[]): Command[] {
  const lost = takeFrom(id, keys);
  put(id, [...new Set(keys)]);
  changed();
  return lost;
}

/** Back to the default keys: one command (taking them back from whoever has them now), or all. */
export function resetKeys(id?: Command) {
  if (!id) overrides = {};
  else {
    const gave = keysFor(id);
    delete overrides[id];
    takeFrom(id, keysFor(id));
    // A key this one had borrowed goes home, if nobody uses it.
    for (const c of COMMANDS) {
      const back = c.keys.filter((k) => gave.includes(k) && !COMMANDS.some((x) => keysFor(x.id).includes(k)));
      if (c.id !== id && back.length) put(c.id, c.keys.filter((k) => back.includes(k) || keysFor(c.id).includes(k)).concat(keysFor(c.id).filter((k) => !c.keys.includes(k))));
    }
  }
  changed();
}

/** Keys the app or the system keeps for itself, and what they do. */
const TAKEN: Record<string, string> = {
  Escape: "backs out of things",
  Tab: "moves between buttons",
  "Mod+O": "opens a folder",
  "Mod+,": "opens Settings",
  "Mod+/": "shows this list",
  "Mod+Q": "quits",
  "Mod+W": "closes the window",
  "Mod+H": "hides the app",
  "Mod+M": "minimizes the window",
  "Mod+C": "copies",
  "Mod+V": "pastes",
  "Mod+X": "cuts",
  "Mod+A": "selects all"
};

/** Why a combo can't be a shortcut, or null if it can. */
export function takenBy(combo: string): string | null {
  return TAKEN[combo] ?? null;
}

// ---- Reading keys ----

const MODIFIERS = new Set(["Meta", "Control", "Alt", "Shift", "CapsLock", "Fn", "OS", "Hyper", "Super", "AltGraph", "Dead", "Process", "Unidentified"]);
/** Shifted punctuation that means the plain key ("+" is zoom in, like "="). */
const UNSHIFT: Record<string, string> = { "{": "[", "}": "]", "+": "=" };

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/** "Shift+ArrowLeft" style name for a key press, or null for a modifier on its own. */
export function comboOf(e: KeyLike, mac = isMac): string | null {
  const physical = /^Key([A-Z])$/.exec(e.code ?? "")?.[1];
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code ?? "")?.[1];
  const typed = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  // ⌥ changes what a Mac key types (⌥X is "≈"), and a Cyrillic or Greek
  // layout types no Latin letters: then the physical key counts.
  const foreign = typed.length === 1 && /\p{L}/u.test(typed) && !/^[A-Z]$/.test(typed);
  let key = physical && (e.altKey || foreign) ? physical : (digit ?? typed);
  if (MODIFIERS.has(key)) return null;
  // Punctuation is read as typed, so "?" is itself, not Shift+/.
  const punctuation = key.length === 1 && !/[A-Z0-9]/.test(key);
  key = UNSHIFT[key] ?? key;
  const parts: string[] = [];
  if (mac && e.ctrlKey) parts.push("Ctrl");
  if (mac ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey && !punctuation) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

/** The command a combo runs, if any. */
export function commandOf(combo: string): Command | null {
  if (!byCombo) {
    byCombo = new Map();
    for (const c of COMMANDS) for (const k of keysFor(c.id)) if (!byCombo.has(k)) byCombo.set(k, c.id);
  }
  return byCombo.get(combo) ?? null;
}

export function commandFor(e: KeyboardEvent): Command | null {
  const combo = comboOf(e);
  const c = combo ? commandOf(combo) : null;
  // Where punctuation sits on a shifted digit ("=" is Shift+0 on a German keyboard), what was typed counts too.
  if (c || e.altKey || e.ctrlKey || e.metaKey || e.key.length !== 1 || /[a-z0-9]/i.test(e.key)) return c;
  return commandOf(UNSHIFT[e.key] ?? e.key);
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

const MAC_NAMES: Record<string, string> = { Ctrl: "⌃", Mod: "⌘", Shift: "⇧", Alt: "⌥", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc", Backspace: "⌫", Delete: "⌦", Enter: "↩" };
const PC_NAMES: Record<string, string> = { Mod: "Ctrl", ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down", Escape: "Esc" };

/** Pretty key for hints: "⇧←" on a Mac, "Shift+Left" elsewhere. */
export function keyLabel(k: string, mac = isMac): string {
  return k
    .split("+")
    .map((p) => (mac ? MAC_NAMES : PC_NAMES)[p] ?? p)
    .join(mac ? "" : "+");
}

/** A command's first key, for hints ("" when it has none). */
export function hint(id: Command): string {
  const k = keysFor(id)[0];
  return k ? keyLabel(k) : "";
}

/** A tooltip with the command's key: "Loop (⇧L)". */
export function withHint(label: string, id: Command): string {
  const k = hint(id);
  return k ? `${label} (${k})` : label;
}
