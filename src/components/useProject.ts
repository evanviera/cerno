import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Backend, ProxyJob } from "../ipc";
import type { FileEntry, LeftOut, MediaCheck, MediaItem, MediaMeta, ProxyProgress, QueuedJob, Shot } from "../types";
import type { CernoEvent, EventBody } from "../lib/events";
import { parseLines, publicKey, signEvent } from "../lib/events.js";
import { AGENTS_MD, parseProject, paths, type ProjectFile } from "../lib/folder.js";
import { groupFiles } from "../lib/shots.js";
import { groupVersions, type Maybe } from "../lib/versions.js";
import { reduce, type ReviewState } from "../lib/state.js";
import { Eta, isSource, loadChecks, runningTimes, saveChecks, splitReviewable } from "../lib/reviewable.js";

// One open review folder: its shots and versions, proxies, and everyone's
// notes. Re-reads when the folder changes (a teammate's file synced in).

export interface Project {
  root: string;
  file: ProjectFile | null;
  /** Only what can be reviewed. */
  shots: Shot[];
  /** Pairs of shots that may be one: files to ask about. */
  maybe: Maybe[];
  /** Files in the folder that can't be reviewed (no picture, unreadable, failed), and why. */
  leftOut: LeftOut[];
  /** Movies being checked before they're listed. */
  checking: number;
  /** Jobs in line for review copies here, first first (the one being made isn't in it). */
  queue: QueuedJob[];
  /** Make this item's review copy next. */
  prioritize(id: string): void;
  /** Check a left-out file again (it may have finished copying in). */
  recheck(item: MediaItem): Promise<void>;
  metas: Record<string, MediaMeta>;
  progress: Record<string, ProxyProgress>;
  events: CernoEvent[];
  state: ReviewState;
  /** Which client link each client event came through: event id -> link id. */
  clientFrom: Map<string, string>;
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
  const [checks, setChecks] = useState<Record<string, MediaCheck>>(loadChecks);
  const checksRef = useRef(checks);
  checksRef.current = checks;
  const [checkOff, setCheckOff] = useState(false);
  const [queue, setQueue] = useState<QueuedJob[]>([]);
  const eta = useRef(new Eta());
  const settleTimer = useRef(0);
  const [events, setEvents] = useState<CernoEvent[]>([]);
  const [clientFrom, setClientFrom] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef(name);
  nameRef.current = name;
  const asked = useRef(new Set<string>());
  const idCache = useRef(new Map<string, string>());
  /** Items already sent to be read through, by file, id and copies. */
  const confirmed = useRef(new Set<string>());

  const readNotes = useCallback(async () => {
    const list = await backend.readNotes(root);
    const all: CernoEvent[] = [];
    const from = new Map<string, string>();
    for (const f of list) {
      const got = parseLines(f.text);
      all.push(...got);
      const link = paths.clientLink(f.path);
      if (link) for (const e of got) from.set(e.id, link);
    }
    setEvents(all);
    setClientFrom(from);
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
      // Items that aren't the file their copies were made from: is the id really theirs? ("ids" answers.)
      const unsure = drafts.flatMap((d, i) => {
        const m = have[got[i]];
        const key = `${stamp(d)}|${got[i]}|${m?.madeAt}`;
        if (!m || !d.local || confirmed.current.has(key) || isSource(d, m)) return [];
        confirmed.current.add(key);
        return [{ paths: d.paths, id: got[i] }];
      });
      if (unsure.length) await backend.confirmIds(root, unsure, nameRef.current).catch((e) => console.warn("confirm_ids", e));
      const settled = (d: (typeof drafts)[number]) => Date.now() - d.mtime >= SETTLE_MS;
      const settling = drafts.some((d, i) => got[i] && !have[got[i]] && d.local && !settled(d));
      // Before a movie is listed, check it has a picture (a header read).
      const unchecked = drafts.map((d, i) => ({ d, id: got[i] })).filter(({ d, id }) => id && d.kind === "video" && d.local && !have[id] && !checksRef.current[id] && settled(d));
      let known = checksRef.current;
      if (unchecked.length) {
        try {
          const found = await backend.checkMedia(
            root,
            unchecked.map(({ d, id }) => ({ id, path: d.paths[0] }))
          );
          known = { ...checksRef.current };
          for (const c of found) known[c.id] = c;
          checksRef.current = known;
          setChecks(known);
          saveChecks(known);
        } catch (e) {
          // No checker (ffmpeg missing): list everything; making copies will say what's wrong.
          console.warn("check_media", e);
          setCheckOff(true);
        }
      }
      // Make proxies for local media that has none, smallest first so most of
      // the folder is ready soonest. The native side skips anything another
      // computer has claimed or is already making.
      const jobs: (ProxyJob & { size: number })[] = [];
      drafts.forEach((d, i) => {
        const id = got[i];
        if (!id || have[id] || !d.local || asked.current.has(id) || d.kind === "sequence" || !settled(d)) return;
        const v = known[id]?.verdict;
        if (d.kind === "video" && v !== "ok" && !(v === undefined && checkOffRef.current)) return;
        asked.current.add(id);
        jobs.push({ id, kind: d.kind, paths: d.paths, size: d.size });
      });
      jobs.sort((a, b) => a.size - b.size);
      // Copies made before waveforms get one, from their own sound.
      drafts.forEach((d, i) => {
        const id = got[i];
        const m = id ? have[id] : undefined;
        if (!m || !m.hasAudio || m.wave || m.kind === "image" || asked.current.has(`wave:${id}`)) return;
        asked.current.add(`wave:${id}`);
        jobs.push({ id, kind: "wave", paths: d.paths, size: d.size });
      });
      // Copies made without a scrub copy get one, from the review copy, by
      // a computer that has it on disk (the native side checks).
      drafts.forEach((d, i) => {
        const id = got[i];
        if (!id || have[id]?.scrub !== false || asked.current.has(`scrub:${id}`)) return;
        asked.current.add(`scrub:${id}`);
        jobs.push({ id, kind: "scrub", paths: d.paths, size: d.size });
      });
      // Copies made before 0.4 could have the wrong color: a computer with the original checks.
      drafts.forEach((d, i) => {
        const id = got[i];
        if (!id || !have[id] || have[id].color || !d.local || asked.current.has(`color:${id}`)) return;
        asked.current.add(`color:${id}`);
        jobs.push({ id, kind: "color", paths: d.paths, size: d.size });
      });
      if (jobs.length)
        await backend.makeProxies(
          root,
          jobs.map(({ size: _s, ...j }) => j),
          nameRef.current
        );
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
  const checkOffRef = useRef(checkOff);
  checkOffRef.current = checkOff;

  // Open: project.json (made when the folder was set up), AGENTS.md, first scan.
  useEffect(() => {
    let dead = false;
    setLoading(true);
    setEvents([]);
    setMetas({});
    asked.current.clear();
    idCache.current.clear();
    confirmed.current.clear();
    void (async () => {
      // App checks the folder is set up first; opening one never makes a project.
      const p = parseProject(await backend.readText(root, paths.project));
      if (!p) throw new Error("Couldn't read this project's file. Check that the folder is still synced, then open it again.");
      if ((await backend.readText(root, paths.agents)) !== AGENTS_MD) await backend.writeText(root, paths.agents, AGENTS_MD).catch(() => {});
      if (dead) return;
      setFile(p);
      // Corrections to versions are in the notes, so have them for the first list.
      await Promise.all([readNotes().catch(() => {}), rescan()]);
      await backend.watch(root);
    })().catch((e) => !dead && setError(String(e)));
    return () => {
      dead = true;
      void backend.watch(null);
    };
  }, [backend, root, rescan, readNotes]);

  // A teammate's notes or a finished proxy arrived.
  useEffect(() => {
    let timer = 0;
    let scan = false;
    const stopChange = backend.on("folder-changed", (payload) => {
      const changed = Array.isArray(payload) ? payload.map(String) : [String(payload ?? "")];
      // Someone renamed the project.
      if (changed.includes(paths.project)) {
        void backend.readText(root, paths.project).then((t) => {
          const p = parseProject(t);
          if (p) setFile((prev) => (prev && prev.id === p.id && prev.name !== p.name ? { ...prev, name: p.name } : prev));
        }, () => {});
      }
      scan ||= changed.some((p) => !p.startsWith("cerno-data/notes/") && p !== paths.project);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void (scan ? rescan() : readNotes());
        scan = false;
      }, 300);
    });
    const stopProxy = backend.on("proxy", (payload) => {
      const p = { ...(payload as ProxyProgress) };
      if (p.state === "making") p.eta = eta.current.update(p.id, p.pct ?? 0, Date.now());
      else eta.current.forget(p.id);
      setProgress((prev) => ({ ...prev, [p.id]: p }));
      if (p.state === "ready") void loadMetas(Object.values(idsRef.current));
      if (p.state === "not-media") {
        const known = { ...checksRef.current, [p.id]: { id: p.id, verdict: "no-picture" as const } };
        checksRef.current = known;
        setChecks(known);
        saveChecks(known);
      }
    });
    // A file turned out not to be the one its id's copies are of: it has its own id now.
    const stopIds = backend.on("ids", () => {
      idCache.current.clear();
      void rescan();
    });
    const stopQueue = backend.on("queue", (payload) => setQueue(Array.isArray(payload) ? (payload as QueuedJob[]) : []));
    void backend.proxyQueue().then(setQueue, () => {});
    return () => {
      window.clearTimeout(timer);
      stopChange();
      stopProxy();
      stopQueue();
      stopIds();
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

  const prioritize = useCallback((id: string) => void backend.prioritize(root, id).catch(() => {}), [backend, root]);

  const recheck = useCallback(async (item: MediaItem) => {
    if (!item.id) return;
    const { [item.id]: _old, ...rest } = checksRef.current;
    checksRef.current = rest;
    setChecks(rest);
    saveChecks(rest);
    asked.current.delete(item.id);
    setProgress(({ [item.id]: _p, ...others }) => others);
    await rescanRef.current();
  }, []);

  // Only what can be reviewed is listed (lib/reviewable).
  const state = useMemo(() => (events.length ? reduce(events) : EMPTY), [events]);
  // The same corrections keep the same object, so a new note doesn't regroup the folder.
  const fixStamp = useMemo(
    () =>
      events
        .flatMap((e) => (e.kind === "group" || e.kind === "number" ? [e.id] : []))
        .sort()
        .join(),
    [events]
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fixes = useMemo(() => state.fixes, [fixStamp]);
  const times = useMemo(() => runningTimes(metas, checks), [metas, checks]);
  const { shots: all, maybe } = useMemo(() => groupVersions(groupFiles(files), ids, times, fixes), [files, ids, times, fixes]);
  const split = useMemo(() => splitReviewable(all, metas, checks, progress, !checkOff), [all, metas, checks, progress, checkOff]);
  const { shots, leftOut, checking } = split;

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
      setClientFrom((prev) => new Map([...prev, ...fresh.map((e): [string, string] => [e.id, share])]));
      await backend.appendLines(
        root,
        paths.clientNotes(share),
        fresh.map((e) => JSON.stringify(e))
      );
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

  return {
    root,
    file,
    shots,
    maybe,
    leftOut,
    checking,
    queue,
    prioritize,
    recheck,
    metas,
    progress,
    events,
    state,
    clientFrom,
    me,
    loading,
    error,
    add,
    addClient,
    rescan,
    makeSequence,
    downloads,
    download,
    retry
  };
}
