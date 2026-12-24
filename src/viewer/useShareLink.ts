import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CernoEvent, EventBody } from "../lib/events";
import type { ShareInfoPublic, ShareManifest } from "../lib/share";
import { newSecret, signEvent, verifyEvent } from "../lib/events.js";
import { contentKey } from "../lib/seal.js";
import { clientAllowed, fetchOpen, fileName, fileUrl, listNotes, postNote, readManifest, reportOpen, shareInfo } from "../lib/share.js";
import { sealedSource } from "../lib/sealedSource.js";
import type { Buffered, ByteSource } from "../player/bytes";
import { CopyPool } from "./pool.js";

// One client link in the browser: open it (with its password), read and unseal
// its review copies as they play, and keep its notes in step with the team.

export interface LinkPlace {
  id: string;
  key: string;
}

/** "/s/<id>#<key>" (or "/d/…", a delivery) on the review service; "?s=<id>#<key>" on the Vite dev server. */
export function placeFrom(loc: Pick<Location, "pathname" | "search" | "hash">): LinkPlace | null {
  const id = /^\/[sd]\/([A-Za-z0-9_-]{16})\/?$/.exec(loc.pathname)?.[1] ?? new URLSearchParams(loc.search).get("s");
  const key = /^#([0-9a-f]{64})$/.exec(loc.hash)?.[1];
  return id && /^[A-Za-z0-9_-]{16}$/.test(id) && key ? { id, key } : null;
}

/** The service is whoever served this page, unless the build says otherwise. */
export function viewerService(): string {
  return (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SERVICE_URL || location.origin;
}

const SECRET = "cerno:viewer:secret";
const NAME = "cerno:viewer:name";

/** A key for this browser, so the team can tell one reviewer's notes from another's. */
export function browserSecret(): string {
  let s = localStorage.getItem(SECRET);
  if (!s || !/^[0-9a-f]{64}$/.test(s)) {
    s = newSecret();
    localStorage.setItem(SECRET, s);
  }
  return s;
}

const SEEN = "cerno:viewer:seen";
/** Opening the link again within this long is still the same visit. */
const VISIT_MS = 30 * 60_000;

/** Tell the team the link was opened: once a visit, and not who opened it. */
function visit(service: string, id: string): void {
  let seen: Record<string, number> = {};
  try {
    seen = JSON.parse(localStorage.getItem(SEEN) ?? "{}") as Record<string, number>;
  } catch {
    // start over
  }
  const now = Date.now();
  if (now - (seen[id] ?? 0) < VISIT_MS) return;
  const recent = Object.entries(seen).filter(([, at]) => now - at < VISIT_MS);
  localStorage.setItem(SEEN, JSON.stringify({ ...Object.fromEntries(recent), [id]: now }));
  void reportOpen(service, id).catch(() => {});
}

export const savedName = () => localStorage.getItem(NAME) ?? "";
export const saveName = (n: string) => localStorage.setItem(NAME, n.trim().slice(0, 60));

export type Phase = "loading" | "password" | "open" | "error";

export interface ShareLink {
  phase: Phase;
  error: string | null;
  info: ShareInfoPublic | null;
  manifest: ShareManifest | null;
  events: CernoEvent[];
  unlock(password: string): Promise<void>;
  /** Unsealed bytes of one of an item's files, fetched once. */
  file(media: string, name: string): Promise<Uint8Array>;
  /** One of an item's files, read a stretch at a time (review and scrub copies, sound). */
  source(media: string, name: string): Promise<ByteSource>;
  /** The same, buffered for a player. It stays in memory for a while after the player closes, so going back to a version is quick. */
  copy(media: string, name: "review.mp4" | "scrub.mp4"): Promise<Buffered>;
  post(body: EventBody, name: string): Promise<CernoEvent>;
}

export function useShareLink(service: string, place: LinkPlace | null): ShareLink {
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<ShareInfoPublic | null>(null);
  const [manifest, setManifest] = useState<ShareManifest | null>(null);
  const [remote, setRemote] = useState<{ event: CernoEvent; team: boolean }[]>([]);
  const [mine, setMine] = useState<CernoEvent[]>([]);
  const ckey = useRef<Uint8Array | null>(null);
  const cache = useRef(new Map<string, Promise<Uint8Array>>());
  const sources = useRef(new Map<string, Promise<ByteSource>>());
  const pool = useRef(new CopyPool());

  const open = useCallback(
    async (password: string) => {
      if (!place) return;
      const m = await readManifest(service, place.id, place.key, password);
      ckey.current = contentKey(place.key, password);
      setManifest(m);
      setPhase("open");
      visit(service, place.id);
      document.title = m.title || "Review";
    },
    [service, place]
  );

  useEffect(() => {
    if (!place) {
      setError("This link is missing its key. Ask for the link again, and copy all of it.");
      setPhase("error");
      return;
    }
    shareInfo(service, place.id)
      .then(async (i) => {
        setInfo(i);
        if (i.password) setPhase("password");
        else await open("");
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setPhase("error");
      });
  }, [service, place, open]);

  // Notes on the link: the client's own and everyone else's, plus the team's answers.
  useEffect(() => {
    if (phase !== "open" || !place) return;
    let dead = false;
    let last = 0;
    const pull = async () => {
      try {
        const got = await listNotes(service, place.id, place.key, last);
        last = got.last;
        if (!dead && got.notes.length) setRemote((r) => [...r, ...got.notes]);
      } catch {
        // offline for a moment
      }
    };
    void pull();
    const t = window.setInterval(() => void pull(), 8000);
    return () => {
      dead = true;
      window.clearInterval(t);
    };
  }, [phase, service, place]);

  const events = useMemo(() => {
    if (!manifest) return [];
    const media = manifest.items.map((i) => i.id);
    const team = [...manifest.notes, ...remote.filter((r) => r.team).map((r) => r.event)].filter((e) => verifyEvent(e) && !e.client);
    const clients = [...remote.filter((r) => !r.team).map((r) => r.event), ...mine];
    const byId = new Map([...team, ...clients].map((e) => [e.id, e]));
    const seen = new Set<string>();
    return [...team, ...clients.filter((e) => clientAllowed(e, media, byId))].filter((e) => !seen.has(e.id) && !!seen.add(e.id));
  }, [manifest, remote, mine]);

  const file = useCallback(
    (media: string, name: string) => {
      const n = fileName(media, name);
      let p = cache.current.get(n);
      if (!p) {
        if (!place || !ckey.current) return Promise.reject(new Error("The link isn't open."));
        p = fetchOpen(service, place.id, ckey.current, n);
        p.catch(() => cache.current.delete(n));
        cache.current.set(n, p);
      }
      return p;
    },
    [service, place]
  );

  const source = useCallback(
    (media: string, name: string) => {
      const n = fileName(media, name);
      let p = sources.current.get(n);
      if (!p) {
        if (!place || !ckey.current) return Promise.reject(new Error("The link isn't open."));
        p = sealedSource(fileUrl(service, place.id, n), ckey.current, n);
        p.catch(() => sources.current.delete(n));
        sources.current.set(n, p);
      }
      return p;
    },
    [service, place]
  );
  const copy = useCallback(
    async (media: string, name: "review.mp4" | "scrub.mp4") => pool.current.open(fileName(media, name), await source(media, name), name === "review.mp4" ? "review" : "scrub"),
    [source]
  );

  const post = useCallback(
    async (body: EventBody, name: string) => {
      if (!place) throw new Error("The link isn't open.");
      const e = signEvent({ ...body, client: true }, browserSecret(), name);
      setMine((m) => [...m, e]);
      try {
        await postNote(service, place.id, place.key, e);
      } catch (err) {
        setMine((m) => m.filter((x) => x.id !== e.id));
        throw err;
      }
      return e;
    },
    [service, place]
  );

  return { phase, error, info, manifest, events, unlock: open, file, source, copy, post };
}
