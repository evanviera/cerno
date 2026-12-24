// Forme pairing (docs/forme-pairing.md): Forme apps on one computer find
// each other through cards in the system's app-data folder, and hand work to
// each other with small notes. Nothing here leaves the computer, and no app
// ever gets another's keys.

import { parseHint, type FolderHint } from "./folders.js";

export interface CernoCard {
  app: "cerno";
  format: 1;
  projects: { id: string; name: string; path: string }[];
}

/** Cerno's card with this project first (up to 40 projects, most recent first). */
export function cernoCard(prevText: string | null, project: { id: string; name: string; path: string }): CernoCard {
  let prev: CernoCard["projects"] = [];
  try {
    const p = JSON.parse(prevText ?? "{}") as Partial<CernoCard>;
    if (Array.isArray(p.projects)) prev = p.projects.filter((x) => x && typeof x.id === "string" && typeof x.path === "string");
  } catch {
    // start over
  }
  return { app: "cerno", format: 1, projects: [project, ...prev.filter((x) => x.id !== project.id && x.path !== project.path)].slice(0, 40) };
}

export interface AtriumTarget {
  workspace: string;
  workspaceName: string;
  channel: string;
  channelName: string;
  email?: string;
}

export function atriumChannels(cardText: string | null): AtriumTarget[] {
  try {
    const card = JSON.parse(cardText ?? "{}") as { workspaces?: { id: string; name: string; email?: string; channels?: { id: string; name: string }[] }[] };
    return (card.workspaces ?? []).flatMap((w) => (w.channels ?? []).map((c) => ({ workspace: w.id, workspaceName: w.name, channel: c.id, channelName: c.name, email: w.email })));
  } catch {
    return [];
  }
}

/** A place in Limn a card can go. */
export interface LimnTarget {
  /** The vault's id on Limn's card; "" until Limn gives it one. */
  vault: string;
  vaultName: string;
  path: string;
  /** "" for the vault's first board, when Limn hasn't listed its boards yet. */
  board: string;
  boardName: string;
}

/** Limn's boards on this computer, a vault at a time. "old" when Limn is too old to make cards from notes. */
export function limnTargets(cardText: string | null): LimnTarget[] | "old" {
  try {
    const card = JSON.parse(cardText ?? "{}") as { vaults?: { id?: string; name?: string; path?: string; boards?: { id: string; name: string }[] }[] };
    const vaults = (card.vaults ?? []).filter((v) => v && typeof v.path === "string" && v.path);
    if (vaults.length && !vaults.some((v) => Array.isArray(v.boards))) return "old";
    return vaults.flatMap((v) => {
      const at = { vault: v.id ?? "", vaultName: v.name || v.path!.split(/[\\/]/).filter(Boolean).pop() || v.path!, path: v.path! };
      return (v.boards ?? [{ id: "", name: "First board" }]).map((b) => ({ ...at, board: b.id, boardName: b.name }));
    });
  } catch {
    return [];
  }
}

/** A note asking Limn for a card. Limn checks it, makes the card and clears the note. */
export function limnNote(to: LimnTarget, o: { shot: string; label: string; text: string; frame: number; image?: string; link: string; by: { name: string; email?: string } }) {
  return {
    format: 1,
    from: "cerno",
    event: "card",
    vault: to.vault,
    path: to.path,
    board: to.board || undefined,
    title: `${o.shot} ${o.label}, frame ${o.frame + 1}: ${o.text.split("\n")[0].slice(0, 80) || "drawing"}`,
    text: o.text,
    image: o.image,
    link: o.link,
    by: o.by,
    at: Date.now()
  };
}

export function locusBoards(cardText: string | null): { id: string; name: string; path: string }[] {
  try {
    const card = JSON.parse(cardText ?? "{}") as { boards?: { id: string; name: string; path: string }[] };
    return (card.boards ?? []).filter((b) => b.id && b.path);
  } catch {
    return [];
  }
}

/** A note Cerno leaves for Atrium. Atrium checks it against Cerno's card and the
 *  project folder, writes the message text itself and posts it as you. */
export interface CernoNote {
  format: 1;
  from: "cerno";
  project: string;
  workspace: string;
  channel: string;
  /** link: "look at this frame"; approved; share: a client link; client-note: a client left notes. */
  event: "link" | "approved" | "share" | "client-note";
  /** The version it's about; for a client link, its first item. */
  media?: string;
  /** How many more versions a client link holds. */
  more?: number;
  frame?: number;
  url?: string;
  link?: string;
  by: { name: string; email?: string };
  at: number;
}

/** cerno://open/<project>/<media>?frame=<n> (frame 0-based in the link, shown +1). */
export function cernoLink(project: string, media: string, frame?: number): string {
  return `cerno://open/${project}/${media}${frame !== undefined ? `?frame=${frame}` : ""}`;
}

/** The same as a web link, for messages, cards and email: forme.md opens the app from it.
 *  A copied link also carries `hint` (folders.ts hintFragment): what the project is called and where it lives. */
export function webLink(project: string, media: string, frame?: number, hint = ""): string {
  return `https://forme.md/open/cerno/${project}/${media}${frame ? `?frame=${frame}` : ""}${hint}`;
}

/** Where a project is on this computer: folders opened lately, then everything on Cerno's card. */
export function projectPaths(id: string, cardText: string | null): string[] {
  try {
    const card = JSON.parse(cardText ?? "{}") as Partial<CernoCard>;
    return (card.projects ?? []).filter((p) => p?.id === id && typeof p.path === "string").map((p) => p.path);
  } catch {
    return [];
  }
}

export interface CernoLink {
  project: string;
  media: string;
  frame: number;
  hint: FolderHint | null;
}

export function parseCernoLink(url: string): CernoLink | null {
  const m = /^cerno:\/\/open\/(project_[0-9a-f]{16})\/([0-9a-f]{16})(?:\?frame=(\d+))?(#.*)?$/.exec(url.trim());
  return m ? { project: m[1], media: m[2], frame: Number(m[3] ?? 0), hint: parseHint(m[4]) } : null;
}

/** Sortable, unique note file name (without .json). */
export function noteName(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
