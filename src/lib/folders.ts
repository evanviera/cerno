// A folder the app can open, as the named project people know it by. What the
// native side finds is in src-tauri/src/folders.rs; this is the wording, the
// short location shown under a name, and the hint a link carries. This file is
// the same in the Limn, Locus and Cerno repos; change them together.

export interface FolderProject {
  path: string;
  name: string;
  /** Stable id, "" when it has none. */
  id: string;
  /** Who set it up, "" when unknown. */
  by: string;
}

/** What a folder is to this app (folders.rs `FolderCheck`). */
export interface FolderCheck {
  state: "missing" | "ready" | "syncing" | "new";
  project: FolderProject;
  inside: FolderProject | null;
  below: FolderProject[];
  others: { app: string; name: string }[];
}

export interface RecentProject {
  path: string;
  name: string;
  id?: string;
  /** When it was last opened here (ms). */
  at?: number;
}

/** What each app calls its folder. */
export interface FolderWords {
  app: string;
  /** "project", "board", "workspace". */
  noun: string;
  /** What setting up adds, as a sentence. */
  adds: string;
}

export const folderBase = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** The cloud drive a path is on and the folders inside it, or null. Never includes the account's email. */
function cloudParts(path: string): string[] | null {
  const parts = path.split(/[\\/]/).filter(Boolean);
  const mac = parts.indexOf("CloudStorage");
  if (mac > 0 && parts[mac - 1] === "Library" && parts[mac + 1]) {
    const [service] = parts[mac + 1].split("-");
    const name = { GoogleDrive: "Google Drive", OneDrive: "OneDrive", Dropbox: "Dropbox", Box: "Box" }[service] ?? service;
    return [name, ...parts.slice(mac + 2)];
  }
  const icloud = parts.indexOf("com~apple~CloudDocs");
  if (icloud > 0) return ["iCloud Drive", ...parts.slice(icloud + 1)];
  // Google Drive on Windows is a drive letter.
  if (/^[A-Z]:$/i.test(parts[0] ?? "") && /^(My Drive|Shared drives)$/.test(parts[1] ?? "")) return ["Google Drive", ...parts.slice(1)];
  const named = parts.findIndex((p) => /^(Dropbox|Google Drive|OneDrive)( \(.+\)| - .+)?$/.test(p));
  return named >= 0 ? [parts[named].replace(/( \(.+\)| - .+)$/, ""), ...parts.slice(named + 1)] : null;
}

const SEP = " › ";

/** Where a folder is, short enough to read: "Google Drive › Sky Series › Editorial". */
export function placeOf(path: string): string {
  let parts = cloudParts(path);
  if (parts) parts = parts.filter((p, i) => i !== 1 || !/^(My Drive|Shared drives)$/.test(p));
  else {
    parts = path.split(/[\\/]/).filter(Boolean);
    if (/^(Users|home)$/.test(parts[0] ?? "")) parts = parts.slice(2);
    else if (/^[A-Z]:$/i.test(parts[0] ?? "") && parts[1] === "Users") parts = parts.slice(3);
    else if (parts[0] === "Volumes") parts = parts.slice(1);
  }
  if (parts.length > 4) parts = [parts[0], "…", ...parts.slice(-2)];
  return parts.join(SEP) || path;
}

/** When a project was last opened: "Today", "Yesterday", "Mon", "Dec 12". */
export function openedWhen(at: number | undefined, now = Date.now()): string {
  if (!at) return "";
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const days = Math.round((midnight - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const d = new Date(at);
  if (days < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });
}

/** A project at the top of the recent list. One that moved (same id) keeps a single entry. */
export function addRecent(list: RecentProject[], p: FolderProject, at = Date.now(), max = 12): RecentProject[] {
  return [{ path: p.path, name: p.name, id: p.id, at }, ...list.filter((r) => r.path !== p.path && !(p.id && r.id === p.id))].slice(0, max);
}

/** The project a link belongs to, for people who don't have it here yet. */
export interface FolderHint {
  name: string;
  /** Where it is in the shared drive, "" when it isn't on one. */
  place: string;
}

/** The hint as a link's #fragment. Browsers never send a fragment to the server, so names stay between the people sharing the link. */
export function hintFragment(name: string, path: string): string {
  const place = cloudParts(path)?.join("/") ?? "";
  return `#${new URLSearchParams({ name, ...(place && { in: place }) }).toString()}`;
}

export function parseHint(fragment: string | null | undefined): FolderHint | null {
  const q = new URLSearchParams((fragment ?? "").replace(/^#/, ""));
  const clean = (s: string | null) => (s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 300);
  const name = clean(q.get("name"));
  return name ? { name, place: clean(q.get("in")).split("/").filter(Boolean).join(SEP) } : null;
}

/** What to tell someone whose link points at a folder they haven't opened. */
export function lookFor(hint: FolderHint | null, words: FolderWords): string {
  if (!hint) return `This link's ${words.noun} hasn't been opened on this computer. Open its folder once, and its links will work.`;
  return `This link is for the ${words.noun} “${hint.name}”, which hasn't been opened on this computer. ${hint.place ? `Look for its folder in ${hint.place}.` : "Ask whoever sent the link which folder it's in."}`;
}
