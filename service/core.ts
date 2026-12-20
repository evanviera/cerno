import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { verifyAttestation, verifyText } from "../src/lib/account.js";

// The review service's whole job, shared by the Cloudflare Worker
// (service/worker.ts) and the local dev server (service/dev-server.ts):
//   - live rooms: forward sealed messages between the people in a room, keep nothing
//   - client links: hold sealed review copies and sealed client notes until the link expires
// It never sees a key, a frame, a shot name or a note.

export const MAX_SHARE_BYTES = 4 * 1024 ** 3;
export const MAX_DAYS = 31;
export const MAX_NOTES = 2000;
export const MAX_NOTE_BOX = 64 * 1024;
export const MAX_LIVE_MSG = 32 * 1024;
const MAX_SKEW_MS = 10 * 60_000;

export const ID = /^[A-Za-z0-9_-]{16}$/;
export const ROOM = /^[0-9a-f]{32}$/;
export const FILE = /^(manifest|[0-9a-f]{16}\.(review\.mp4|scrub\.mp4|poster\.jpg|still\.jpg))$/;

export interface ShareRecord {
  id: string;
  owner: string;
  email: string | null;
  token: string;
  expires: number;
  downloads: boolean;
  password: boolean;
  size: number;
  ready: boolean;
  createdAt: number;
  /** File name -> the size of each uploaded part. Files go up in parts of up to PART_BYTES. */
  files: Record<string, number[]>;
}

/** Workers take request bodies up to 100 MB, so the app uploads big files in parts. */
export const PART_BYTES = 32 * 1024 ** 2;
export const MAX_PARTS = Math.ceil(MAX_SHARE_BYTES / PART_BYTES);

export interface ShareStore {
  get(id: string): Promise<ShareRecord | null>;
  /** false if a link with this id already exists. */
  create(rec: ShareRecord): Promise<boolean>;
  setReady(id: string): Promise<void>;
  /** Keep one part's bytes and record its size. */
  putPart(id: string, name: string, part: number, body: ArrayBuffer): Promise<void>;
  /** The whole file: its parts one after another. */
  getFile(id: string, name: string, parts: number): Promise<ReadableStream | ArrayBuffer | null>;
  /** Take the link down: record, files and notes. */
  remove(id: string): Promise<void>;
  /** team: sent with the link's upload token, so by the team's computer that made the link. */
  addNote(id: string, box: string, team: boolean): Promise<number | null>;
  notes(id: string, after: number): Promise<NoteBox[]>;
}

export interface NoteBox {
  seq: number;
  box: string;
  team?: true;
}

export const totalSize = (parts: number[] | undefined) => (parts ?? []).reduce((a, b) => a + b, 0);

export interface ServiceEnv {
  /** The Forme account service's public key. Unset (dev): anyone can make a link. */
  accountsKey?: string;
}

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-expose-headers": "content-length"
};

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: cors });
const fail = (error: string, status: number) => json({ error }, status);

function bearer(req: Request): string {
  return (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
}

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function isLive(rec: ShareRecord | null, now: number): rec is ShareRecord {
  return !!rec && rec.expires > now;
}

export async function handleApi(req: Request, store: ShareStore, env: ServiceEnv, now = Date.now()): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "shares", id, ...]
  if (parts[1] === "config") return json({ signIn: !!env.accountsKey });
  if (parts[1] !== "shares") return fail("Not found", 404);

  // Make a link.
  if (parts.length === 2 && req.method === "POST") {
    const b = (await req.json().catch(() => null)) as { id?: string; expires?: number; downloads?: boolean; password?: boolean; size?: number; att?: unknown; device?: string; at?: number; sig?: string } | null;
    if (!b || typeof b.id !== "string" || !ID.test(b.id)) return fail("Bad link id", 400);
    if (typeof b.expires !== "number" || b.expires <= now || b.expires > now + MAX_DAYS * 86_400_000) return fail(`Links can last up to ${MAX_DAYS} days.`, 400);
    if (typeof b.size !== "number" || b.size <= 0 || b.size > MAX_SHARE_BYTES) return fail("That's too much to share in one link.", 413);
    if (typeof b.device !== "string" || !/^[0-9a-f]{64}$/.test(b.device) || typeof b.at !== "number" || Math.abs(b.at - now) > MAX_SKEW_MS || typeof b.sig !== "string") return fail("Bad request", 400);
    if (!verifyText(`cerno-share:${b.id}:${b.expires}:${b.size}`, b.at, b.sig, b.device)) return fail("Bad signature", 401);
    let email: string | null = null;
    if (env.accountsKey) {
      if (!verifyAttestation(b.att, env.accountsKey, b.device)) return fail("Sign in to make links.", 401);
      email = (b.att as { email: string }).email;
    }
    const rec: ShareRecord = { id: b.id, owner: b.device, email, token: bytesToHex(randomBytes(32)), expires: b.expires, downloads: !!b.downloads, password: !!b.password, size: b.size, ready: false, createdAt: now, files: {} };
    if (!(await store.create(rec))) return fail("That link already exists.", 409);
    return json({ token: rec.token });
  }

  const id = parts[2];
  if (!id || !ID.test(id)) return fail("Not found", 404);
  const rec = await store.get(id);
  if (!rec) return fail("Not found", 404);
  const owner = same(bearer(req), rec.token);

  if (parts.length === 3 && req.method === "DELETE") {
    if (!owner) return fail("Not yours", 403);
    await store.remove(id);
    return json({ ok: true });
  }
  if (!isLive(rec, now)) return fail("This link has expired.", 410);

  if (parts.length === 3 && req.method === "GET") {
    if (!rec.ready) return fail("Not found", 404);
    return json({ id, expires: rec.expires, password: rec.password, downloads: rec.downloads, ready: rec.ready, files: Object.entries(rec.files).map(([name, parts]) => ({ name, size: totalSize(parts) })) });
  }

  if (parts[3] === "ready" && req.method === "POST") {
    if (!owner) return fail("Not yours", 403);
    if (!rec.files.manifest) return fail("Upload the manifest first", 400);
    await store.setReady(id);
    return json({ ok: true });
  }

  if (parts[3] === "files" && parts[4]) {
    const name = decodeURIComponent(parts[4]);
    if (!FILE.test(name)) return fail("Not found", 404);
    if (req.method === "PUT") {
      if (!owner) return fail("Not yours", 403);
      if (rec.ready) return fail("This link is already finished.", 409);
      const part = Number(url.searchParams.get("part") ?? 0);
      const have = rec.files[name]?.length ?? 0;
      // Parts go up in order; sending the last one again is fine (a retry).
      if (!Number.isInteger(part) || part < 0 || part >= MAX_PARTS || part > have) return fail("Send the parts in order.", 400);
      const body = await req.arrayBuffer();
      if (body.byteLength > PART_BYTES) return fail("Parts can be up to 32 MB.", 413);
      const used = Object.entries(rec.files).reduce((s, [n, v]) => s + (n === name ? totalSize(v.slice(0, part)) : totalSize(v)), 0);
      if (used + body.byteLength > rec.size + 1024) return fail("More than this link said it would hold.", 413);
      await store.putPart(id, name, part, body);
      return json({ ok: true });
    }
    if (req.method === "GET") {
      if (!rec.ready && !owner) return fail("Not found", 404);
      const parts = rec.files[name];
      const body = parts?.length ? await store.getFile(id, name, parts.length) : null;
      if (!body) return fail("Not found", 404);
      return new Response(body, { headers: { ...cors, "content-type": "application/octet-stream", "content-length": String(totalSize(parts)), "cache-control": "private, max-age=3600" } });
    }
  }

  if (parts[3] === "notes") {
    if (!rec.ready) return fail("Not found", 404);
    if (req.method === "POST") {
      const b = (await req.json().catch(() => null)) as { box?: string } | null;
      if (!b || typeof b.box !== "string" || b.box.length > MAX_NOTE_BOX || !/^[A-Za-z0-9+/=]+$/.test(b.box)) return fail("Bad note", 400);
      const seq = await store.addNote(id, b.box, owner);
      if (seq === null) return fail("This link has too many notes.", 429);
      return json({ seq });
    }
    if (req.method === "GET") {
      const after = Math.max(0, Number(url.searchParams.get("after") ?? 0) || 0);
      return json({ notes: await store.notes(id, after) });
    }
  }
  return fail("Not found", 404);
}

/** A live room in memory (dev server, tests): forward each message to everyone else. */
export class LiveHub {
  rooms = new Map<string, Set<{ send(d: string): void }>>();
  join(room: string, conn: { send(d: string): void }) {
    const set = this.rooms.get(room) ?? new Set();
    set.add(conn);
    this.rooms.set(room, set);
    return {
      message: (data: string) => {
        if (typeof data !== "string" || data.length > MAX_LIVE_MSG) return;
        for (const other of set) if (other !== conn) other.send(data);
      },
      leave: () => {
        set.delete(conn);
        if (!set.size) this.rooms.delete(room);
      }
    };
  }
}

/** The viewer page for a link, with no secrets in it (the key stays in the #fragment). */
export function viewerPage(html: string): Response {
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" } });
}

/** Everything in memory: the dev server and tests. */
export class MemoryStore implements ShareStore {
  recs = new Map<string, ShareRecord>();
  blobs = new Map<string, ArrayBuffer>();
  boxes = new Map<string, NoteBox[]>();
  async get(id: string) {
    const r = this.recs.get(id);
    return r ? structuredClone(r) : null;
  }
  async create(rec: ShareRecord) {
    if (this.recs.has(rec.id)) return false;
    this.recs.set(rec.id, structuredClone(rec));
    return true;
  }
  async setReady(id: string) {
    const r = this.recs.get(id);
    if (r) r.ready = true;
  }
  async putPart(id: string, name: string, part: number, body: ArrayBuffer) {
    const r = this.recs.get(id);
    if (!r) return;
    this.blobs.set(`${id}/${name}/${part}`, body);
    const sizes = r.files[name] ?? [];
    sizes[part] = body.byteLength;
    r.files[name] = sizes;
  }
  async getFile(id: string, name: string, parts: number) {
    const bufs: Uint8Array[] = [];
    for (let i = 0; i < parts; i += 1) {
      const b = this.blobs.get(`${id}/${name}/${i}`);
      if (!b) return null;
      bufs.push(new Uint8Array(b));
    }
    const out = new Uint8Array(bufs.reduce((a, b) => a + b.length, 0));
    let at = 0;
    for (const b of bufs) {
      out.set(b, at);
      at += b.length;
    }
    return out.buffer;
  }
  async remove(id: string) {
    this.recs.delete(id);
    this.boxes.delete(id);
    for (const k of [...this.blobs.keys()]) if (k.startsWith(`${id}/`)) this.blobs.delete(k);
  }
  async addNote(id: string, box: string, team: boolean) {
    const list = this.boxes.get(id) ?? [];
    if (list.length >= MAX_NOTES) return null;
    const seq = list.length + 1;
    list.push(team ? { seq, box, team } : { seq, box });
    this.boxes.set(id, list);
    return seq;
  }
  async notes(id: string, after: number) {
    return (this.boxes.get(id) ?? []).filter((n) => n.seq > after);
  }
  /** Take down expired links (the Worker does this with an alarm per link). */
  async sweep(now = Date.now()) {
    for (const [id, r] of this.recs) if (r.expires <= now) await this.remove(id);
  }
}
