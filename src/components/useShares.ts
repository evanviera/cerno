import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Backend } from "../ipc";
import type { AppConfig, MediaItem } from "../types";
import type { Project } from "./useProject";
import type { ShareInfo } from "../lib/events";
import { serviceUrl } from "../lib/live.js";
import { contentKey, newKey, sealFile, shareId } from "../lib/seal.js";
import { clientAllowed, createShare, deleteShare, fileName, listNotes, MANIFEST, markReady, postNote, shareUrl, teamEventsFor, uploadFile, type ShareManifest } from "../lib/share.js";
import { findMedia } from "../lib/shots.js";

// Making client links, and bringing clients' notes back into the folder.
// The computer that made a link keeps its upload token (on the device) and is
// the one that copies the link's notes into cerno-data/notes/client-<id>.jsonl.

const MINE = "cerno:shares";

function mine(): Record<string, { token: string; last: number }> {
  try {
    return JSON.parse(localStorage.getItem(MINE) ?? "{}");
  } catch {
    return {};
  }
}
function saveMine(m: Record<string, { token: string; last: number }>) {
  localStorage.setItem(MINE, JSON.stringify(m));
}

export interface ShareOptions {
  title: string;
  items: MediaItem[];
  days: number;
  password: string;
  downloads: boolean;
  includeNotes: boolean;
}

export interface Shares {
  service: string;
  list: ShareInfo[];
  owned: (id: string) => boolean;
  create(o: ShareOptions, progress: (p: number, what: string) => void): Promise<ShareInfo>;
  remove(s: ShareInfo): Promise<void>;
  needsSignIn(): Promise<boolean>;
}

export function useShares({ backend, project, config }: { backend: Backend; project: Project; config: AppConfig }): Shares {
  const service = serviceUrl(config.serviceUrl);
  const list = useMemo(() => project.state.shares.filter((s) => s.expires > Date.now()), [project.state.shares]);
  const projectRef = useRef(project);
  projectRef.current = project;

  const create = useCallback(
    async (o: ShareOptions, progress: (p: number, what: string) => void) => {
      const p = projectRef.current;
      const secret = await backend.deviceSecret();
      const key = newKey();
      const id = shareId(key);
      const ckey = contentKey(key, o.password);
      const files: { name: string; bytes: Uint8Array }[] = [];
      const manifest: ShareManifest = { format: 1, title: o.title, from: config.name, createdAt: Date.now(), downloads: o.downloads, items: [], notes: [] };
      let i = 0;
      for (const item of o.items) {
        const meta = p.metas[item.id];
        if (!meta) continue;
        progress((i++ / o.items.length) * 0.3, `Reading ${item.label}`);
        const names = meta.kind === "image" ? ["still.jpg", "poster.jpg"] : ["review.mp4", "scrub.mp4", "poster.jpg"];
        const got: string[] = [];
        for (const n of names) {
          const buf = await backend.readMedia(p.root, item.id, n);
          if (!buf) continue;
          files.push({ name: fileName(item.id, n), bytes: await sealFile(new Uint8Array(buf), ckey, fileName(item.id, n)) });
          got.push(n);
        }
        const hit = findMedia(p.shots, item.id);
        manifest.items.push({ id: item.id, shot: hit?.shot.name ?? item.name, label: item.label, name: item.name, kind: item.kind, meta, files: got });
        if (o.includeNotes) manifest.notes.push(...p.events.filter((e) => e.media === item.id || (e.target && p.state.byId.get(e.target)?.media === item.id)));
      }
      if (!manifest.items.length) throw new Error("None of these versions have review copies yet.");
      files.push({ name: MANIFEST, bytes: await sealFile(new TextEncoder().encode(JSON.stringify(manifest)), ckey, MANIFEST) });
      const size = files.reduce((s, f) => s + f.bytes.length, 0);
      const expires = Date.now() + o.days * 86_400_000;
      progress(0.3, "Starting the link");
      const { token } = await createShare(service, { id, expires, downloads: o.downloads, password: !!o.password, size }, config.account ? (config.account as never) : null, secret);
      let sent = 0;
      for (const f of files) {
        progress(0.3 + (sent / size) * 0.7, "Uploading");
        await uploadFile(service, id, token, f.name, f.bytes, (q) => progress(0.3 + ((sent + q * f.bytes.length) / size) * 0.7, "Uploading"));
        sent += f.bytes.length;
      }
      await markReady(service, id, token);
      const m = mine();
      m[id] = { token, last: 0 };
      saveMine(m);
      const info: ShareInfo = { id, key, url: shareUrl(service, id, key), title: o.title, media: manifest.items.map((x) => x.id), expires, password: !!o.password, downloads: o.downloads, notes: o.includeNotes };
      await p.add({ kind: "share", share: info });
      progress(1, "Done");
      return info;
    },
    [backend, config, service]
  );

  const remove = useCallback(
    async (s: ShareInfo) => {
      const m = mine();
      if (m[s.id]) await deleteShare(service, s.id, m[s.id].token).catch(() => {});
      delete m[s.id];
      saveMine(m);
      await projectRef.current.add({ kind: "unshare", target: s.id });
    },
    [service]
  );

  // For links this computer made: bring clients' notes into the folder, and
  // send the team's newer notes, replies and statuses on those versions to
  // the link, so the client sees answers without a new link.
  useEffect(() => {
    const ownedShares = list.filter((s) => mine()[s.id]);
    if (!ownedShares.length) return;
    let dead = false;
    const pull = async () => {
      for (const s of ownedShares) {
        const m = mine();
        if (!m[s.id]) continue;
        try {
          const { notes, last } = await listNotes(service, s.id, s.key, 0);
          const p = projectRef.current;
          const incoming = notes.filter((n) => !n.team).map((n) => n.event);
          const known = new Map([...p.events, ...incoming].map((e) => [e.id, e]));
          const ok = incoming.filter((e) => clientAllowed(e, s.media, known));
          if (!dead && ok.length) await p.addClient(s.id, ok);
          const since = p.events.find((e) => e.kind === "share" && e.share?.id === s.id)?.at ?? Date.now();
          const there = new Set(notes.map((n) => n.event.id));
          for (const e of teamEventsFor(s.media, since, p.events, known, !!s.notes)) {
            if (dead) break;
            if (!there.has(e.id)) await postNote(service, s.id, s.key, e, m[s.id].token);
          }
          m[s.id].last = last;
          saveMine(m);
        } catch {
          // offline or expired; try again later
        }
      }
    };
    void pull();
    const t = window.setInterval(() => void pull(), 20_000);
    return () => {
      dead = true;
      window.clearInterval(t);
    };
  }, [list, service]);

  const needsSignIn = useCallback(async () => {
    try {
      const r = await fetch(`${service.replace(/\/$/, "")}/api/config`);
      const c = (await r.json()) as { signIn?: boolean };
      return c.signIn !== false && !config.account;
    } catch {
      return !config.account;
    }
  }, [service, config.account]);

  return { service, list, owned: (id) => !!mine()[id], create, remove, needsSignIn };
}
