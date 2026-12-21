// Every keyboard command with its default keys. Components look commands up
// here instead of hard-coding keys, so the shortcuts sheet and (later)
// rebinding have one source. Typing in a text field never triggers these.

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
  | "mute"
  | "speed1"
  | "speed2"
  | "speedHalf"
  | "toggleNotes"
  | "toggleList"
  | "undoStroke"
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
  group: "Playback" | "Move" | "Review" | "View";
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
  { id: "prevShot", label: "Previous shot", keys: ["ArrowUp"], group: "Review" },
  { id: "nextShot", label: "Next shot", keys: ["ArrowDown"], group: "Review" },
  { id: "draw", label: "Draw on the frame", keys: ["D"], group: "Review" },
  { id: "note", label: "Write a note on this frame", keys: ["N"], group: "Review" },
  { id: "undoStroke", label: "Undo last stroke", keys: ["Mod+Z"], group: "Review" },
  { id: "approve", label: "Approve this version", keys: ["Shift+A"], group: "Review" },
  { id: "compare", label: "Compare versions", keys: ["C"], group: "View" },
  { id: "zoomIn", label: "Zoom in", keys: ["="], group: "View" },
  { id: "zoomOut", label: "Zoom out", keys: ["-"], group: "View" },
  { id: "zoomFit", label: "Fit the frame to the window", keys: ["Z"], group: "View" },
  { id: "zoomActual", label: "Actual size (100%)", keys: ["Shift+Z"], group: "View" },
  { id: "guides", label: "Guides on / off", keys: ["Shift+G"], group: "View" },
  { id: "fullScreen", label: "Full screen", keys: ["F"], group: "View" },
  { id: "leave", label: "Leave full screen", keys: ["Escape"], group: "View" },
  { id: "toggleList", label: "Show or hide shots", keys: ["Mod+1"], group: "View" },
  { id: "toggleNotes", label: "Show or hide notes", keys: ["Mod+2"], group: "View" },
  { id: "help", label: "Keyboard shortcuts", keys: ["?"], group: "View" }
];

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** "Shift+ArrowLeft" style name for a key event. */
export function comboOf(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  let key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  // "?" arrives with Shift on most layouts; keep it as itself.
  if (e.shiftKey && !(key === "?" || key === "{" || key === "}")) parts.push("Shift");
  if (key === "{") key = "[";
  if (key === "}") key = "]";
  parts.push(key);
  return parts.join("+");
}

const byCombo = new Map<string, Command>();
for (const c of COMMANDS) for (const k of c.keys) byCombo.set(k.toUpperCase(), c.id);

export function commandFor(e: KeyboardEvent): Command | null {
  return byCombo.get(comboOf(e).toUpperCase()) ?? null;
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

/** Pretty key for hints: "⇧←" on a Mac, "Shift+Left" elsewhere. */
export function keyLabel(k: string): string {
  const mac: Record<string, string> = { Mod: "⌘", Shift: "⇧", Alt: "⌥", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Space: "Space" };
  const other: Record<string, string> = { Mod: "Ctrl", ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down" };
  return k
    .split("+")
    .map((p) => (isMac ? mac[p] : other[p]) ?? p)
    .join(isMac ? "" : "+");
}

export function hint(id: Command): string {
  const c = COMMANDS.find((x) => x.id === id);
  return c ? keyLabel(c.keys[0]) : "";
}
