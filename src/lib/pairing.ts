// Forme pairing (docs/forme-pairing.md): Forme apps on one computer find
// each other through cards in the system's app-data folder, and hand work to
// each other with small notes. Nothing here leaves the computer, and no app
// ever gets another's keys.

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

export function limnVaults(cardText: string | null): { id: string; name: string; path: string }[] {
  try {
    const card = JSON.parse(cardText ?? "{}") as { vaults?: { id: string; name: string; path: string }[] };
    return (card.vaults ?? []).filter((v) => v.id && v.path);
  } catch {
    return [];
  }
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
  media?: string;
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

export function parseCernoLink(url: string): { project: string; media: string; frame: number } | null {
  const m = /^cerno:\/\/open\/(project_[0-9a-f]{16})\/([0-9a-f]{16})(?:\?frame=(\d+))?$/.exec(url.trim());
  return m ? { project: m[1], media: m[2], frame: Number(m[3] ?? 0) } : null;
}

/** Sortable, unique note file name (without .json). */
export function noteName(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
