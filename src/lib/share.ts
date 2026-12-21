import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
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

async function call<T>(service: string, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${service.replace(/\/$/, "")}${path}`, init);
  } catch {
    throw new Error("Couldn't reach the review service. Check your connection.");
  }
  if (res.status === 410) throw new Error("This link has expired.");
  if (res.status === 404) throw new Error("This link doesn't exist (or was taken down).");
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Something went wrong (${res.status}).`);
  return data;
}

export async function createShare(service: string, body: { id: string; expires: number; downloads: boolean; password: boolean; size: number }, account: Account | null, secret: string): Promise<{ token: string }> {
  const at = Date.now();
  const device = publicKey(secret);
  const sig = signText(`cerno-share:${body.id}:${body.expires}:${body.size}`, at, secret);
  return call(service, "/api/shares", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, att: account?.att ?? null, device, at, sig }) });
}

/** The service takes files in parts of up to 32 MB (service/core.ts PART_BYTES). */
export const PART_BYTES = 32 * 1024 ** 2;

export async function uploadFile(service: string, id: string, token: string, name: string, bytes: Uint8Array, onProgress?: (p: number) => void): Promise<void> {
  const parts = Math.max(1, Math.ceil(bytes.length / PART_BYTES));
  for (let part = 0; part < parts; part += 1) {
    const body = bytes.subarray(part * PART_BYTES, Math.min(bytes.length, (part + 1) * PART_BYTES));
    for (let attempt = 0; ; attempt += 1) {
      try {
        await call(service, `/api/shares/${id}/files/${encodeURIComponent(name)}?part=${part}`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" }, body: body.slice() as BodyInit });
        break;
      } catch (e) {
        if (attempt >= 2 || !(e instanceof Error) || !e.message.startsWith("Couldn't reach")) throw e;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
    onProgress?.((part + 1) / parts);
  }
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

/** Download a sealed file, reporting progress (0–1). */
export async function fetchSealed(service: string, id: string, name: string, onProgress?: (p: number) => void): Promise<Uint8Array> {
  const res = await fetch(`${service.replace(/\/$/, "")}/api/shares/${id}/files/${encodeURIComponent(name)}`);
  if (!res.ok || !res.body) throw new Error(res.status === 410 ? "This link has expired." : "Couldn't download this version.");
  const total = Number(res.headers.get("content-length") ?? 0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (total) onProgress?.(got / total);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Download and open a sealed file at once, so only the plain copy is held (review copies run to gigabytes). */
export async function fetchOpen(service: string, id: string, key: Uint8Array, name: string, onProgress?: (p: number) => void): Promise<Uint8Array> {
  const res = await fetch(`${service.replace(/\/$/, "")}/api/shares/${id}/files/${encodeURIComponent(name)}`);
  if (!res.ok || !res.body) throw new Error(res.status === 410 ? "This link has expired." : "Couldn't download this version.");
  const total = Number(res.headers.get("content-length") ?? 0);
  const reader = res.body.getReader();
  let got = 0;
  return openStream(
    async () => {
      const { done, value } = await reader.read();
      if (done) return null;
      got += value.length;
      if (total) onProgress?.(got / total);
      return value;
    },
    key,
    name
  );
}

/** Upload a file that arrives in pieces of PART_BYTES (the last may be shorter). */
export async function uploadParts(service: string, id: string, token: string, name: string, pieces: AsyncIterable<Uint8Array>, onPart?: (bytes: number) => void): Promise<void> {
  let part = 0;
  for await (const body of pieces) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await call(service, `/api/shares/${id}/files/${encodeURIComponent(name)}?part=${part}`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" }, body: body.slice() as BodyInit });
        break;
      } catch (e) {
        if (attempt >= 2 || !(e instanceof Error) || !e.message.startsWith("Couldn't reach")) throw e;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
    part += 1;
    onPart?.(body.length);
  }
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
