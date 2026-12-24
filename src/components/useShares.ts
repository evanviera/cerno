import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Backend } from "../ipc";
import type { AppConfig, MediaItem, MediaMeta } from "../types";
import type { Project } from "./useProject";
import type { ShareInfo } from "../lib/events";
import type { ClientLink } from "../lib/state";
import { serviceUrl } from "../lib/live.js";
import { contentKey, newKey, sealedSize, sealFile, sealStream, shareId } from "../lib/seal.js";
import {
  clientAllowed,
  createShare,
  deleteShare,
  fileName,
  Gone,
  linkOpens,
  linkStorage,
  listNotes,
  MANIFEST,
  markReady,
  PART_BYTES,
  postNote,
  shareUrl,
  teamEventsFor,
  teamOf,
  uploadFile,
  uploadParts,
  type Opens,
  type ShareManifest
} from "../lib/share.js";
import type { ByteSource } from "../player/bytes";
import { findMedia } from "../lib/shots.js";
import { Eta, etaLabel, sizeLabel } from "../lib/reviewable.js";

// Making client links, and bringing clients' notes back into the folder.
// The computer that made a link keeps its upload token (on the device) and is
// the one that copies the link's notes into cerno-data/notes/client-<id>.jsonl.

const MINE = "cerno:shares";

/** What a client's browser needs to know about a version. Where the original is in the team's folder stays with the team. */
export function clientMeta(m: MediaMeta): MediaMeta {
  return { ...m, source: { name: m.source.name, size: m.source.size } };
}

/** `since`: when the link's own copy of the team's notes was made; newer ones are sent on. */
type Mine = Record<string, { token: string; last: number; since?: number }>;

function mine(): Mine {
  try {
    return JSON.parse(localStorage.getItem(MINE) ?? "{}");
  } catch {
    return {};
  }
}
function saveMine(m: Mine) {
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

/** A link being made. It goes on while the dialog is closed: a feature's review copies take a while to upload. */
export interface ShareJob {
  title: string;
  /** 0 to 1. */
  p: number;
  what: string;
  made?: ShareInfo;
  error?: string;
}

export interface Shares {
  service: string;
  /** The links that work now. */
  list: ClientLink[];
  owned: (id: string) => boolean;
  job: ShareJob | null;
  /** Make a link (see `job`). One at a time. */
  make(o: ShareOptions): void;
  /** Stop making it; what was uploaded is taken down again. */
  stop(): void;
  /** Done with the finished (or failed) job. */
  dismiss(): void;
  /** Bytes to upload for these versions. */
  sizeOf(items: MediaItem[]): Promise<number>;
  /** Take a link down. False if the service couldn't be reached: the link still works then. */
  remove(s: ShareInfo): Promise<boolean>;
  /** How often a link was opened (lib/share linkOpens). */
  opens(id: string): Promise<Opens | null>;
  needsSignIn(): Promise<boolean>;
  /** What this project's links hold and may hold, in bytes. */
  storage(): Promise<{ used: number; cap: number } | null>;
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** The files a version goes to a client as. */
function linkFiles(meta: MediaMeta): string[] {
  if (meta.kind === "image") return ["still.jpg", "poster.jpg"];
  return ["review.mp4", ...(meta.scrub === false ? [] : ["scrub.mp4"]), ...(meta.audio ? ["audio.m4a"] : []), "poster.jpg"];
}

export function useShares({ backend, project, config, flash }: { backend: Backend; project: Project; config: AppConfig; flash: (t: string) => void }): Shares {
  const service = serviceUrl(config.serviceUrl);
  const list = useMemo(() => project.state.shares.filter((s) => s.expires > Date.now()), [project.state.shares]);
  const projectRef = useRef(project);
  projectRef.current = project;

  const create = useCallback(
    async (o: ShareOptions, progress: (p: number, what: string) => void, signal?: AbortSignal) => {
      const p = projectRef.current;
      const secret = await backend.deviceSecret();
      const key = newKey();
      const id = shareId(key);
      const ckey = contentKey(key, o.password);
      const files: { name: string; src: ByteSource }[] = [];
      const manifest: ShareManifest = { format: 1, title: o.title, from: config.name, createdAt: Date.now(), downloads: o.downloads, items: [], notes: [] };
      let i = 0;
      for (const item of o.items) {
        const meta = p.metas[item.id];
        if (!meta) continue;
        progress((i++ / o.items.length) * 0.05, `Reading ${item.label}`);
        const got: string[] = [];
        for (const n of linkFiles(meta)) {
          const src = await backend.mediaSource(p.root, item.id, n);
          if (!src) continue;
          files.push({ name: fileName(item.id, n), src });
          got.push(n);
        }
        const hit = findMedia(p.shots, item.id);
        manifest.items.push({ id: item.id, shot: hit?.shot.name ?? item.name, label: item.label, name: item.name, kind: item.kind, meta: clientMeta(meta), files: got });
        if (o.includeNotes) manifest.notes.push(...p.events.filter((e) => e.media === item.id || (e.target && p.state.byId.get(e.target)?.media === item.id)));
      }
      if (!manifest.items.length) throw new Error("None of these versions have review copies yet.");
      const sealedManifest = await sealFile(new TextEncoder().encode(JSON.stringify(manifest)), ckey, MANIFEST);
      const size = files.reduce((t, f) => t + sealedSize(f.src.size), 0) + sealedManifest.length;
      const expires = Date.now() + o.days * 86_400_000;
      progress(0.05, "Starting the link");
      const { token } = await createShare(
        service,
        { id, expires, downloads: o.downloads, password: !!o.password, size, team: p.file ? teamOf(p.file.live) : undefined },
        config.account ? (config.account as never) : null,
        secret
      );
      // Each file is sealed and sent a part at a time, so a long cut is never held whole.
      let sent = 0;
      const eta = new Eta();
      const step = (bytes: number) => {
        sent += bytes;
        const left = etaLabel(eta.update(id, sent / size, Date.now()));
        progress(0.05 + (sent / size) * 0.95, `${sizeLabel(sent)} of ${sizeLabel(size)}${left ? `, ${left}` : ""}`);
      };
      eta.update(id, 0, Date.now());
      progress(0.05, `Uploading ${sizeLabel(size)}`);
      try {
        for (const f of files)
          await uploadParts(
            service,
            id,
            token,
            f.name,
            sealStream((at, n) => f.src.read(at, n), f.src.size, ckey, f.name, PART_BYTES),
            step,
            signal
          );
        await uploadFile(service, id, token, MANIFEST, sealedManifest, signal);
        signal?.throwIfAborted();
        await markReady(service, id, token);
      } catch (e) {
        await deleteShare(service, id, token).catch(() => {}); // or the service drops it after a day
        throw e;
      }
      const m = mine();
      m[id] = { token, last: 0, since: manifest.createdAt };
      saveMine(m);
      const info: ShareInfo = {
        id,
        key,
        url: shareUrl(service, id, key),
        title: o.title,
        media: manifest.items.map((x) => x.id),
        expires,
        password: !!o.password,
        downloads: o.downloads,
        notes: o.includeNotes
      };
      await p.add({ kind: "share", share: info });
      progress(1, "Done");
      return info;
    },
    [backend, config, service]
  );

  const [job, setJob] = useState<ShareJob | null>(null);
  const stopper = useRef<AbortController | null>(null);
  const flashRef = useRef(flash);
  flashRef.current = flash;
  const make = useCallback(
    (o: ShareOptions) => {
      if (stopper.current) return;
      const stop = (stopper.current = new AbortController());
      setJob({ title: o.title, p: 0, what: "Starting" });
      void create(o, (p, what) => !stop.signal.aborted && setJob({ title: o.title, p, what }), stop.signal)
        .then(
          (made) => {
            setJob({ title: o.title, p: 1, what: "", made });
            flashRef.current(`The link for ${o.title} is ready`);
          },
          (e: unknown) => {
            if (stop.signal.aborted || isAbort(e)) setJob(null);
            else setJob({ title: o.title, p: 0, what: "", error: e instanceof Error ? e.message : String(e) });
          }
        )
        .finally(() => (stopper.current = null));
    },
    [create]
  );
  const stop = useCallback(() => {
    stopper.current?.abort();
    setJob(null);
  }, []);
  const dismiss = useCallback(() => !stopper.current && setJob(null), []);
  const sizeOf = useCallback(
    async (items: MediaItem[]) => {
      const p = projectRef.current;
      const sizes = await Promise.all(
        items.flatMap((item) =>
          p.metas[item.id]
            ? linkFiles(p.metas[item.id]).map((n) =>
                backend.mediaSource(p.root, item.id, n).then(
                  (s) => (s ? sealedSize(s.size) : 0),
                  () => 0
                )
              )
            : []
        )
      );
      return sizes.reduce((a, b) => a + b, 0);
    },
    [backend]
  );

  const remove = useCallback(
    async (s: ShareInfo) => {
      const m = mine();
      if (!m[s.id]) return false;
      try {
        await deleteShare(service, s.id, m[s.id].token);
      } catch (e) {
        if (!(e instanceof Gone)) return false;
      }
      const left = mine();
      delete left[s.id];
      saveMine(left);
      await projectRef.current.add({ kind: "unshare", target: s.id });
      return true;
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
          const since = m[s.id].since ?? p.events.find((e) => e.kind === "share" && e.share?.id === s.id)?.at ?? Date.now();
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

  const storage = useCallback(async () => {
    const live = projectRef.current.file?.live;
    return live ? linkStorage(service, live, config.account ? (config.account as never) : null, await backend.deviceSecret()) : null;
  }, [backend, service, config.account]);

  const opens = useCallback(
    async (id: string) => {
      const live = projectRef.current.file?.live;
      return live ? linkOpens(service, id, live) : null;
    },
    [service]
  );

  return { service, list, opens, owned: (id) => !!mine()[id], job, make, stop, dismiss, sizeOf, remove, needsSignIn, storage };
}
