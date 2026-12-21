import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Backend, ProxyJob } from "../ipc";
import type { FileEntry, MediaItem, MediaMeta, ProxyProgress, Shot } from "../types";
import type { CernoEvent, EventBody } from "../lib/events";
import { parseLines, publicKey, signEvent } from "../lib/events.js";
import { AGENTS_MD, folderName, newProject, parseProject, paths, type ProjectFile } from "../lib/folder.js";
import { buildShots, groupFiles } from "../lib/shots.js";
import { reduce, type ReviewState } from "../lib/state.js";

// One open review folder: its shots and versions, proxies, and everyone's
// notes. Re-reads when the folder changes (a teammate's file synced in).

export interface Project {
  root: string;
  file: ProjectFile | null;
  shots: Shot[];
  metas: Record<string, MediaMeta>;
  progress: Record<string, ProxyProgress>;
  events: CernoEvent[];
  state: ReviewState;
  me: string;
  loading: boolean;
  error: string | null;
  /** Sign and save an event as this computer. */
  add(body: EventBody): Promise<CernoEvent>;
  /** Copy client notes into this computer's client file for a share. */
  addClient(share: string, events: CernoEvent[]): Promise<void>;
  rescan(): Promise<void>;
  /** For a sequence: make its proxy at this frame rate. */
  makeSequence(id: string, fps: [number, number]): Promise<void>;
  /** Online-only files being downloaded, by first path: 0–1. */
  downloads: Record<string, number>;
  /** Download an online-only item so it can be prepared here. */
  download(item: MediaItem): Promise<void>;
  /** Try making a review copy again after it failed. */
  retry(item: MediaItem): Promise<void>;
}

/** A file changed this recently may still be copying in (an export, a sync): wait before preparing it. */
const SETTLE_MS = 15_000;

const EMPTY = reduce([]);

export function useProject(backend: Backend, root: string, secret: string, name: string): Project {
  const me = useMemo(() => publicKey(secret), [secret]);
  const [file, setFile] = useState<ProjectFile | null>(null);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [ids, setIds] = useState<Record<string, string>>({});
  const [metas, setMetas] = useState<Record<string, MediaMeta>>({});
  const [progress, setProgress] = useState<Record<string, ProxyProgress>>({});
  const [downloads, setDownloads] = useState<Record<string, number>>({});
  const settleTimer = useRef(0);
  const [events, setEvents] = useState<CernoEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef(name);
  nameRef.current = name;
  const asked = useRef(new Set<string>());
  const idCache = useRef(new Map<string, string>());

  const readNotes = useCallback(async () => {
    const list = await backend.readNotes(root);
    const all: CernoEvent[] = [];
    for (const f of list) all.push(...parseLines(f.text));
    setEvents(all);
  }, [backend, root]);

  const loadMetas = useCallback(
    async (wanted: string[]) => {
      const raw = await backend.proxyMetas(root, wanted.filter(Boolean));
      const out: Record<string, MediaMeta> = {};
      for (const [id, text] of Object.entries(raw)) {
        try {
          const m = JSON.parse(text) as MediaMeta;
          if (m.id === id && m.frames > 0) out[id] = m;
        } catch {
          // half-synced; next pass
        }
      }
      setMetas(out);
      return out;
    },
    [backend, root]
  );

  const rescan = useCallback(async () => {
    try {
      const found = await backend.scan(root);
      setFiles(found);
      const drafts = groupFiles(found);
      // Content ids read a little of each file, so only ask for new or changed ones.
      const stamp = (d: (typeof drafts)[number]) => `${d.paths.length}|${d.paths[0]}|${d.paths[d.paths.length - 1]}|${d.size}|${d.mtime}|${d.local}`;
      const fresh = drafts.filter((d) => !idCache.current.has(stamp(d)));
      const fetched = fresh.length ? await backend.mediaIds(root, fresh) : [];
      // An online-only file has no id until a teammate's copies of it sync in, so ask again next time.
      fresh.forEach((d, i) => (fetched[i] || d.local) && idCache.current.set(stamp(d), fetched[i] ?? ""));
      const fallback = new Map(fresh.map((d, i) => [stamp(d), fetched[i] ?? ""]));
      const got = drafts.map((d) => idCache.current.get(stamp(d)) ?? fallback.get(stamp(d)) ?? "");
      const map: Record<string, string> = {};
      drafts.forEach((d, i) => got[i] && (map[d.paths[0]] = got[i]));
      setIds(map);
      const have = await loadMetas(Object.values(map));
      // Make proxies for local media that has none. The native side skips
      // anything another computer has claimed or is already making.
      const jobs: ProxyJob[] = [];
      let settling = false;
      drafts.forEach((d, i) => {
        const id = got[i];
        if (!id || have[id] || !d.local || asked.current.has(id) || d.kind === "sequence") return;
        if (Date.now() - d.mtime < SETTLE_MS) {
          settling = true;
          return;
        }
        asked.current.add(id);
        jobs.push({ id, kind: d.kind, paths: d.paths });
      });
      // Copies made without a scrub copy get one, from the review copy, by
      // a computer that has it on disk (the native side checks).
      drafts.forEach((d, i) => {
        const id = got[i];
        if (!id || have[id]?.scrub !== false || asked.current.has(`scrub:${id}`)) return;
        asked.current.add(`scrub:${id}`);
        jobs.push({ id, kind: "scrub", paths: d.paths });
      });
      if (jobs.length) await backend.makeProxies(root, jobs, nameRef.current);
      window.clearTimeout(settleTimer.current);
      if (settling) settleTimer.current = window.setTimeout(() => void rescanRef.current(), SETTLE_MS);
      await readNotes();
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [backend, root, loadMetas, readNotes]);

  // Open: project.json (made by the first computer), AGENTS.md, first scan.
  useEffect(() => {
    let dead = false;
    setLoading(true);
    setEvents([]);
    setMetas({});
    asked.current.clear();
    idCache.current.clear();
    void (async () => {
      let p = parseProject(await backend.readText(root, paths.project));
      if (!p) {
        p = newProject(folderName(root));
        await backend.writeText(root, paths.project, JSON.stringify(p, null, 2));
        // If two computers raced, keep whichever landed.
        p = parseProject(await backend.readText(root, paths.project)) ?? p;
      }
      if ((await backend.readText(root, paths.agents)) !== AGENTS_MD) await backend.writeText(root, paths.agents, AGENTS_MD).catch(() => {});
      if (dead) return;
      setFile(p);
      await rescan();
      await backend.watch(root);
    })().catch((e) => !dead && setError(String(e)));
    return () => {
      dead = true;
      void backend.watch(null);
    };
  }, [backend, root, rescan]);

  // A teammate's notes or a finished proxy arrived.
  useEffect(() => {
    let timer = 0;
    let scan = false;
    const stopChange = backend.on("folder-changed", (payload) => {
      const changed = Array.isArray(payload) ? payload.map(String) : [String(payload ?? "")];
      scan ||= changed.some((p) => !p.startsWith("cerno-data/notes/"));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void (scan ? rescan() : readNotes());
        scan = false;
      }, 300);
    });
    const stopProxy = backend.on("proxy", (payload) => {
      const p = payload as ProxyProgress;
      setProgress((prev) => ({ ...prev, [p.id]: p }));
      if (p.state === "ready") void loadMetas(Object.values(idsRef.current));
    });
    return () => {
      window.clearTimeout(timer);
      stopChange();
      stopProxy();
    };
  }, [backend, readNotes, rescan, loadMetas]);

  const idsRef = useRef(ids);
  idsRef.current = ids;
  const rescanRef = useRef(rescan);
  rescanRef.current = rescan;

  useEffect(() => {
    const stop = backend.on("download", (payload) => {
      const d = payload as { path: string; pct: number };
      setDownloads((prev) => ({ ...prev, [d.path]: d.pct }));
    });
    return () => {
      stop();
      window.clearTimeout(settleTimer.current);
    };
  }, [backend]);

  const download = useCallback(
    async (item: MediaItem) => {
      const key = item.paths[0];
      setDownloads((prev) => ({ ...prev, [key]: 0 }));
      try {
        await backend.downloadFiles(root, item.paths);
        await rescan();
      } catch (e) {
        setError(String(e));
      } finally {
        setDownloads(({ [key]: _done, ...rest }) => rest);
      }
    },
    [backend, root, rescan]
  );

  const retry = useCallback(
    async (item: MediaItem) => {
      if (!item.id) return;
      setProgress(({ [item.id]: _old, ...rest }) => rest);
      if (item.kind === "sequence") return; // it asks for the frame rate again
      asked.current.add(item.id);
      await backend.makeProxies(root, [{ id: item.id, kind: item.kind, paths: item.paths }], nameRef.current);
    },
    [backend, root]
  );

  // Files that turned out to have no picture (sound-only movies) aren't shown.
  const shots = useMemo(() => {
    const all = buildShots(files, ids);
    const hidden = (v: { id: string }) => !!v.id && progress[v.id]?.state === "not-media";
    if (!all.some((s) => s.versions.some(hidden))) return all;
    return all.map((s) => ({ ...s, versions: s.versions.filter((v) => !hidden(v)) })).filter((s) => s.versions.length > 0);
  }, [files, ids, progress]);
  const state = useMemo(() => (events.length ? reduce(events) : EMPTY), [events]);

  const add = useCallback(
    async (body: EventBody) => {
      const e = signEvent(body, secret, nameRef.current || "Someone");
      setEvents((prev) => [...prev, e]);
      await backend.appendLines(root, paths.notes(me), [JSON.stringify(e)]);
      return e;
    },
    [backend, root, secret, me]
  );

  const addClient = useCallback(
    async (share: string, incoming: CernoEvent[]) => {
      const known = new Set(events.map((e) => e.id));
      const fresh = incoming.filter((e) => !known.has(e.id));
      if (!fresh.length) return;
      setEvents((prev) => [...prev, ...fresh]);
      await backend.appendLines(root, paths.clientNotes(share), fresh.map((e) => JSON.stringify(e)));
    },
    [backend, root, events]
  );

  const makeSequence = useCallback(
    async (id: string, fps: [number, number]) => {
      const item = shots.flatMap((s) => s.versions).find((v) => v.id === id);
      if (!item) return;
      asked.current.add(id);
      await backend.makeProxies(root, [{ id, kind: "sequence", paths: item.paths, fps }], nameRef.current);
    },
    [backend, root, shots]
  );

  return { root, file, shots, metas, progress, events, state, me, loading, error, add, addClient, rescan, makeSequence, downloads, download, retry };
}
