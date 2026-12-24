import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { MediaKind, MediaMeta } from "../types";
import type { CernoEvent } from "./events";
import type { Account } from "./account";
import { signText } from "./account.js";
import { publicKey, verifyEvent } from "./events.js";
import { contentKey, openFile, openStream, openText, sealFile, sealText } from "./seal.js";

// Client links. The app uploads only sealed review proxies to the review
// service (a Worker with an R2 bucket); the key is in the link's #fragment.
// Clients' notes come back sealed through the same service.

export interface ShareItem {
  id: string;
  shot: string;
  label: string;
  name: string;
  kind: MediaKind;
  meta: MediaMeta;
  files: string[];
}

export interface ShareManifest {
  format: 1;
  title: string;
  from: string;
  createdAt: number;
  downloads: boolean;
  items: ShareItem[];
  /** The team's notes on these versions, if the sharer chose to include them. */
  notes: CernoEvent[];
}

export interface ShareInfoPublic {
  id: string;
  expires: number;
  password: boolean;
  downloads: boolean;
  ready: boolean;
  files: { name: string; size: number }[];
}

export const fileName = (media: string, file: string) => `${media}.${file}`;
export const MANIFEST = "manifest";

/** Where a link's sealed file is. */
export function fileUrl(service: string, id: string, name: string): string {
  return `${service.replace(/\/$/, "")}/api/shares/${id}/files/${encodeURIComponent(name)}`;
}

/** Client notes are sealed with a key from the link alone (a password protects the media). */
export function notesKey(linkKeyHex: string): Uint8Array {
  return hkdf(sha256, hexToBytes(linkKeyHex), new Uint8Array(), utf8ToBytes("cerno-notes-v1"), 32);
}

export function shareUrl(service: string, id: string, key: string): string {
  return `${service.replace(/\/$/, "")}/s/${id}#${key}`;
}

/** Link -> id and key. Accepts the full URL or just the "/s/<id>#<key>" part. */
export function parseShareUrl(href: string): { id: string; key: string } | null {
  const m = /\/s\/([A-Za-z0-9_-]{16})\/?#([0-9a-f]{64})/.exec(href);
  return m ? { id: m[1], key: m[2] } : null;
}

/** The service no longer has this link: it expired or was taken down. */
export class Gone extends Error {}

/** Worth trying again: the network or the service had a moment. */
export class Hiccup extends Error {}

export async function call<T>(service: string, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${service.replace(/\/$/, "")}${path}`, init);
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new Hiccup("Couldn't reach the review service. Check your connection.");
  }
  if ([429, 500, 502, 503, 504].includes(res.status) || (res.status > 507 && res.status < 600)) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Hiccup(data.error ?? `The review service had a problem (${res.status}). Try again in a moment.`);
  }
  if (res.status === 410) throw new Gone("This link has expired.");
  if (res.status === 404) throw new Gone("This link doesn't exist (or was taken down).");
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Something went wrong (${res.status}).`);
  return data;
}

/** What the service knows a project by, to count its links' storage: a hash of its live key, which only the folder has. */
export function teamOf(liveKey: string): string {
  return bytesToHex(sha256(utf8ToBytes(`cerno-team:${liveKey}`))).slice(0, 32);
}

/** How much this project's links hold now, and the most they may. Null if the service can't say. */
export async function linkStorage(service: string, liveKey: string, account: Account | null, secret: string): Promise<{ used: number; cap: number } | null> {
  const team = teamOf(liveKey);
  const at = Date.now();
  const body = { team, att: account?.att ?? null, device: publicKey(secret), at, sig: signText(`cerno-usage:${team}`, at, secret) };
  const r = await call<{ used?: number; cap?: number }>(service, "/api/usage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return r && typeof r.used === "number" && typeof r.cap === "number" ? { used: r.used, cap: r.cap } : null;
}

export async function createShare(
  service: string,
  body: { id: string; expires: number; downloads: boolean; password: boolean; size: number; team?: string },
  account: Account | null,
  secret: string
): Promise<{ token: string }> {
  const at = Date.now();
  const device = publicKey(secret);
  const sig = signText(`cerno-share:${body.id}:${body.expires}:${body.size}`, at, secret);
  return call(service, "/api/shares", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, att: account?.att ?? null, device, at, sig }) });
}

/** The service takes files in parts of up to 32 MB (service/core.ts PART_BYTES). */
export const PART_BYTES = 32 * 1024 ** 2;

/** A long upload rides out a few minutes offline before it gives up. */
const TRIES = 9;

async function putPart(service: string, id: string, token: string, name: string, part: number, body: Uint8Array, signal?: AbortSignal): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    try {
      await call(service, `/api/shares/${id}/files/${encodeURIComponent(name)}?part=${part}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" },
        body: body.slice() as BodyInit,
        signal
      });
      return;
    } catch (e) {
      if (attempt >= TRIES - 1 || !(e instanceof Hiccup)) throw e;
      await new Promise((r) => setTimeout(r, Math.min(60_000, 1000 * 2 ** attempt)));
    }
  }
}

/** Upload a file that arrives in pieces of PART_BYTES (the last may be shorter). */
export async function uploadParts(
  service: string,
  id: string,
  token: string,
  name: string,
  pieces: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  onPart?: (bytes: number) => void,
  signal?: AbortSignal
): Promise<void> {
  let part = 0;
  for await (const body of pieces) {
    await putPart(service, id, token, name, part, body, signal);
    part += 1;
    onPart?.(body.length);
  }
}

/** Upload a small sealed file held whole. */
export async function uploadFile(service: string, id: string, token: string, name: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
  const parts = Array.from({ length: Math.max(1, Math.ceil(bytes.length / PART_BYTES)) }, (_, i) => bytes.subarray(i * PART_BYTES, (i + 1) * PART_BYTES));
  await uploadParts(service, id, token, name, parts, undefined, signal);
}

export async function markReady(service: string, id: string, token: string): Promise<void> {
  await call(service, `/api/shares/${id}/ready`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
}

export async function deleteShare(service: string, id: string, token: string): Promise<void> {
  await call(service, `/api/shares/${id}`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
}

export function shareInfo(service: string, id: string): Promise<ShareInfoPublic> {
  return call(service, `/api/shares/${id}`);
}

/** A client's browser opened the link. Reported once per visit (viewer/useShareLink), with nothing about who. */
export async function reportOpen(service: string, id: string): Promise<void> {
  await call(service, `/api/shares/${id}/opens`, { method: "POST" });
}

export interface Opens {
  count: number;
  /** 0: never. */
  last: number;
  /** Counting began after the link was made. */
  partial?: true;
}

/** How often a link of this project was opened. `null`: it was made before that was counted. */
export async function linkOpens(service: string, id: string, liveKey: string): Promise<Opens | null> {
  const r = await call<{ opens?: Opens | null }>(service, `/api/shares/${id}/opens`, { headers: { authorization: `Bearer ${teamOf(liveKey)}` } });
  return r.opens ?? null;
}

/** Download a sealed file as it is. */
export async function fetchSealed(service: string, id: string, name: string): Promise<Uint8Array> {
  const res = await fetch(fileUrl(service, id, name));
  if (!res.ok || !res.body) throw new Error(res.status === 410 ? "This link has expired." : "Couldn't download this version.");
  return new Uint8Array(await res.arrayBuffer());
}

/** Download and open a sealed file at once, so only the plain copy is held. */
export async function fetchOpen(service: string, id: string, key: Uint8Array, name: string): Promise<Uint8Array> {
  const res = await fetch(fileUrl(service, id, name));
  if (!res.ok || !res.body) throw new Error(res.status === 410 ? "This link has expired." : "Couldn't download this version.");
  const reader = res.body.getReader();
  return openStream(async () => (await reader.read()).value ?? null, key, name);
}

export async function readManifest(service: string, id: string, linkKey: string, password = ""): Promise<ShareManifest> {
  const bytes = await fetchSealed(service, id, MANIFEST);
  let plain: Uint8Array;
  try {
    plain = await openFile(bytes, contentKey(linkKey, password), MANIFEST);
  } catch {
    throw new Error(password ? "That password isn't right." : "This link can't be opened. It may be incomplete.");
  }
  return JSON.parse(new TextDecoder().decode(plain)) as ShareManifest;
}

/** Send an event to the link. With the upload token, it's marked as from the team. */
export async function postNote(service: string, id: string, linkKey: string, e: CernoEvent, token?: string): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  await call(service, `/api/shares/${id}/notes`, { method: "POST", headers, body: JSON.stringify({ box: sealText(JSON.stringify(e), notesKey(linkKey)) }) });
}

export interface LinkNote {
  event: CernoEvent;
  /** Sent by the team's computer that made the link (it checked the event came from the folder). */
  team: boolean;
}

export async function listNotes(service: string, id: string, linkKey: string, after = 0): Promise<{ notes: LinkNote[]; last: number }> {
  const res = await call<{ notes: { seq: number; box: string; team?: boolean }[] }>(service, `/api/shares/${id}/notes?after=${after}`);
  const key = notesKey(linkKey);
  const notes: LinkNote[] = [];
  let last = after;
  for (const n of res.notes) {
    last = Math.max(last, n.seq);
    const text = openText(n.box, key);
    if (!text) continue;
    try {
      notes.push({ event: JSON.parse(text) as CernoEvent, team: !!n.team });
    } catch {
      // not ours
    }
  }
  return { notes, last };
}

/** The version an event is about: its own, or its target note's (for replies, edits, resolves). */
export function mediaOf(e: CernoEvent, byId: Map<string, CernoEvent>): string | undefined {
  if (e.media) return e.media;
  let t = e.target ? byId.get(e.target) : undefined;
  for (let i = 0; t && i < 3; i += 1) {
    if (t.media) return t.media;
    t = t.target ? byId.get(t.target) : undefined;
  }
  return undefined;
}

const CLIENT_KINDS = new Set(["note", "reply", "edit", "delete", "status"]);
const TEAM_KINDS = new Set(["note", "reply", "edit", "delete", "resolve", "reopen", "status"]);

/** What someone on a client link may add: notes, replies, their own edits, and a status, on the versions they were sent. */
export function clientAllowed(e: CernoEvent, media: string[], byId: Map<string, CernoEvent>): boolean {
  if (!verifyEvent(e) || !e.client || !CLIENT_KINDS.has(e.kind)) return false;
  const m = mediaOf(e, byId);
  return !!m && media.includes(m);
}

/** The note a reply, edit or resolve is about. */
function rootOf(e: CernoEvent, byId: Map<string, CernoEvent>): CernoEvent | undefined {
  let t: CernoEvent | undefined = e;
  for (let i = 0; t && t.kind !== "note" && i < 3; i += 1) t = t.target ? byId.get(t.target) : undefined;
  return t?.kind === "note" ? t : undefined;
}

/**
 * The team's events, newer than the link, that belong on it, so the client
 * sees answers without a new link. A link sent without the team's notes only
 * gets the team's answers to the client's own notes.
 */
export function teamEventsFor(media: string[], since: number, events: CernoEvent[], byId: Map<string, CernoEvent>, withNotes: boolean): CernoEvent[] {
  return events.filter((e) => {
    if (e.client || e.at < since || !TEAM_KINDS.has(e.kind) || !media.includes(mediaOf(e, byId) ?? "")) return false;
    return withNotes || (e.kind !== "note" && e.kind !== "status" && !!rootOf(e, byId)?.client);
  });
}

export { sealFile, contentKey };
