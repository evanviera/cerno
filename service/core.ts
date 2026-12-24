import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { verifyAttestation, verifyText } from "../src/lib/account.js";
import { deliveryOf, isWhole, withPart } from "./delivery.js";

// The review service's whole job, shared by the Cloudflare Worker
// (service/worker.ts) and the local dev server (service/dev-server.ts):
//   - live rooms: forward sealed messages between the people in a room, keep nothing
//   - client links: hold sealed review copies and sealed client notes until the link expires
//   - deliveries: hold files for a client to download, sealed too unless the sender asked for a plain link (delivery.ts)
// It never sees a key, a frame, a shot name or a note.

/** One link: a feature-length cut's review copies are about 5 GB. */
export const MAX_SHARE_BYTES = 20 * 1024 ** 3;
/** What a team's links may hold together (and what one person's may), unless the deployment says otherwise. */
export const TEAM_CAP_BYTES = 50 * 1024 ** 3;
/** An upload nobody finished is deleted after this long without a new part. */
export const UNFINISHED_MS = 24 * 3_600_000;
export const MAX_DAYS = 31;
export const MAX_NOTES = 2000;
export const MAX_NOTE_BOX = 64 * 1024;
export const MAX_LIVE_MSG = 32 * 1024;
const MAX_SKEW_MS = 10 * 60_000;

export const ID = /^[A-Za-z0-9_-]{16}$/;
export const ROOM = /^[0-9a-f]{32}$/;
export const FILE = /^(manifest|[0-9a-f]{16}\.(review\.mp4|scrub\.mp4|audio\.m4a|poster\.jpg|still\.jpg)|data\.\d{1,4})$/;
/** A project's name for itself here: a hash of a key only its folder has (src/lib/share.ts teamOf). */
export const TEAM = /^[0-9a-f]{32}$/;

export interface ShareRecord {
  id: string;
  owner: string;
  email: string | null;
  /** The project the link is from, for its storage. Apps before 0.4 don't say. */
  team?: string;
  token: string;
  expires: number;
  downloads: boolean;
  password: boolean;
  size: number;
  ready: boolean;
  createdAt: number;
  /** Files to download rather than versions to review. */
  kind?: "delivery";
  /** A delivery anyone with its plain link can download with any tool: the files' names (data.0, data.1...). These aren't sealed. */
  plain?: string[];
  /** Times a client's browser had every file, and the last time. */
  got?: { count: number; last: number };
  /** Times a client's browser opened it, and the last time. Unset on links made before openings were counted. */
  opens?: Opens;
  /** File name -> the size of each uploaded part. Files go up in parts of up to PART_BYTES. */
  files: Record<string, number[]>;
}

/** Workers take request bodies up to 100 MB, so the app uploads big files in parts. */
export const PART_BYTES = 32 * 1024 ** 2;
/** A delivery's parts are 31 MB (src/lib/delivery.ts), a review link's 32. */
export const MAX_PARTS = Math.ceil(MAX_SHARE_BYTES / (31 * 1024 ** 2)) + 1;

/** Nothing about who or from where: a count and a time. */
export interface Opens {
  count: number;
  /** 0: never. */
  last: number;
  /** Counting began after the link was made, so there may have been more. */
  partial?: true;
}

export function opened(was: Opens | undefined, now: number): Opens {
  return was ? { ...was, count: was.count + 1, last: now } : { count: 1, last: now, partial: true };
}

export interface ShareStore {
  get(id: string): Promise<ShareRecord | null>;
  /** false if a link with this id already exists. */
  create(rec: ShareRecord): Promise<boolean>;
  setReady(id: string): Promise<void>;
  /** Keep one part's bytes and record its size. */
  putPart(id: string, name: string, part: number, body: ArrayBuffer): Promise<void>;
  /** These stretches of a file's parts, one after another. */
  getPieces(id: string, name: string, pieces: Piece[]): Promise<ReadableStream | ArrayBuffer | null>;
  /** Count `size` bytes for this link against each of these (its team, its maker) until it's gone, or say what they already hold. */
  reserve(rec: ShareRecord, cap: number): Promise<{ ok: boolean; used: number }>;
  /** Bytes held by the links counted against a team or person. */
  used(account: string): Promise<number>;
  /** Take the link down: record, files and notes. */
  remove(id: string): Promise<void>;
  /** team: sent with the link's upload token, so by the team's computer that made the link. */
  addNote(id: string, box: string, team: boolean): Promise<number | null>;
  notes(id: string, after: number): Promise<NoteBox[]>;
  /** A client's browser has every file of a delivery. */
  addGot(id: string): Promise<void>;
  /** A client's browser opened the link. */
  addOpen(id: string): Promise<void>;
}

export interface NoteBox {
  seq: number;
  box: string;
  team?: true;
}

/** `length` bytes from `offset` inside one stored part. */
export interface Piece {
  part: number;
  offset: number;
  length: number;
}

/** Which stretches of which parts hold bytes [start, end) of a file. */
export function piecesOf(sizes: number[], start: number, end: number): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  sizes.forEach((size, part) => {
    const from = Math.max(start, at);
    const to = Math.min(end, at + size);
    if (to > from) out.push({ part, offset: from - at, length: to - from });
    at += size;
  });
  return out;
}

/** "bytes=0-1023" or "bytes=1024-" as [start, end); null when it's not a range this service answers. */
export function parseRange(header: string | null, size: number): [number, number] | null {
  const m = /^bytes=(\d{1,15})-(\d{0,15})$/.exec(header?.trim() ?? "");
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] ? Math.min(size, Number(m[2]) + 1) : size;
  return start < end ? [start, end] : null;
}

/** Who a link's storage counts against: the project it's from and the person who made it. */
export function accountsOf(rec: { team?: string; email: string | null }): string[] {
  return [...(rec.team ? [`team:${rec.team}`] : []), ...(rec.email ? [`mail:${rec.email.toLowerCase()}`] : [])];
}

export const totalSize = (parts: number[] | undefined) => (parts ?? []).reduce((a, b) => a + b, 0);

export interface ServiceEnv {
  /** The Forme account service's public key. Unset (dev): anyone can make a link. */
  accountsKey?: string;
  /** Bytes one team's links may hold together. */
  teamCap?: number;
}

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1).replace(/\.0$/, "")} GB`;

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, range",
  "access-control-expose-headers": "content-length, content-range"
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
  const cap = env.teamCap ?? TEAM_CAP_BYTES;
  if (parts[1] === "config") return json({ signIn: !!env.accountsKey, maxLink: Math.min(cap, MAX_SHARE_BYTES) });

  // How much a project's links hold, for someone who has its folder.
  if (parts[1] === "usage" && req.method === "POST") {
    const b = (await req.json().catch(() => null)) as { team?: string; att?: unknown; device?: string; at?: number; sig?: string } | null;
    if (
      !b ||
      typeof b.team !== "string" ||
      !TEAM.test(b.team) ||
      typeof b.device !== "string" ||
      !/^[0-9a-f]{64}$/.test(b.device) ||
      typeof b.at !== "number" ||
      Math.abs(b.at - now) > MAX_SKEW_MS ||
      typeof b.sig !== "string"
    )
      return fail("Bad request", 400);
    if (!verifyText(`cerno-usage:${b.team}`, b.at, b.sig, b.device)) return fail("Bad signature", 401);
    let email: string | null = null;
    if (env.accountsKey) {
      if (!verifyAttestation(b.att, env.accountsKey, b.device)) return fail("Sign in first.", 401);
      email = (b.att as { email: string }).email;
    }
    // Whichever is closer to full: the project's links, or this person's across projects.
    const used = await Promise.all(accountsOf({ team: b.team, email }).map((a) => store.used(a)));
    return json({ used: Math.max(0, ...used), cap });
  }
  if (parts[1] !== "shares") return fail("Not found", 404);

  // Make a link.
  if (parts.length === 2 && req.method === "POST") {
    const b = (await req.json().catch(() => null)) as {
      id?: string;
      expires?: number;
      downloads?: boolean;
      password?: boolean;
      size?: number;
      team?: string;
      kind?: unknown;
      plain?: unknown;
      att?: unknown;
      device?: string;
      at?: number;
      sig?: string;
    } | null;
    if (!b || typeof b.id !== "string" || !ID.test(b.id)) return fail("Bad link id", 400);
    if (typeof b.expires !== "number" || b.expires <= now || b.expires > now + MAX_DAYS * 86_400_000) return fail(`Links can last up to ${MAX_DAYS} days.`, 400);
    if (typeof b.size !== "number" || b.size <= 0 || b.size > MAX_SHARE_BYTES) return fail(`One link can hold up to ${gb(MAX_SHARE_BYTES)}.`, 413);
    if (b.team !== undefined && (typeof b.team !== "string" || !TEAM.test(b.team))) return fail("Bad request", 400);
    if (typeof b.device !== "string" || !/^[0-9a-f]{64}$/.test(b.device) || typeof b.at !== "number" || Math.abs(b.at - now) > MAX_SKEW_MS || typeof b.sig !== "string")
      return fail("Bad request", 400);
    if (!verifyText(`cerno-share:${b.id}:${b.expires}:${b.size}`, b.at, b.sig, b.device)) return fail("Bad signature", 401);
    let email: string | null = null;
    if (env.accountsKey) {
      if (!verifyAttestation(b.att, env.accountsKey, b.device)) return fail("Sign in to make links.", 401);
      email = (b.att as { email: string }).email;
    }
    const rec: ShareRecord = {
      id: b.id,
      owner: b.device,
      email,
      team: b.team,
      token: bytesToHex(randomBytes(32)),
      expires: b.expires,
      downloads: !!b.downloads,
      password: !!b.password,
      size: b.size,
      ready: false,
      createdAt: now,
      opens: { count: 0, last: 0 },
      files: {}
    };
    const delivery = deliveryOf(b);
    if (delivery === null) return fail("Bad request", 400);
    Object.assign(rec, delivery);
    if (await store.get(rec.id)) return fail("That link already exists.", 409);
    const room = await store.reserve(rec, cap);
    if (!room.ok) return fail(`Your links already hold ${gb(room.used)} of ${gb(cap)}, and this one needs ${gb(rec.size)}. Take down a link you don't need any more, then try again.`, 507);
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
    // Only its sender sees a link before it's ready: which parts are here, to carry on an upload.
    if (owner) return json({ id, expires: rec.expires, ready: rec.ready, parts: rec.files, got: rec.got ?? null });
    if (!rec.ready) return fail("Not found", 404);
    return json({
      id,
      expires: rec.expires,
      password: rec.password,
      downloads: rec.downloads,
      ready: rec.ready,
      files: Object.entries(rec.files).map(([name, parts]) => ({ name, size: totalSize(parts) }))
    });
  }

  if (parts[3] === "ready" && req.method === "POST") {
    if (!owner) return fail("Not yours", 403);
    if (!rec.files.manifest) return fail("Upload the manifest first", 400);
    if (rec.kind === "delivery" && !isWhole(rec)) return fail("Some parts are missing.", 409);
    await store.setReady(id);
    return json({ ok: true });
  }

  if (parts[3] === "got" && req.method === "POST") {
    if (!rec.ready || rec.kind !== "delivery") return fail("Not found", 404);
    await store.addGot(id);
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
      // Parts go up in order; sending the last one again is fine (a retry). A delivery's go up several at once, in any order.
      if (!Number.isInteger(part) || part < 0 || part >= MAX_PARTS || (part > have && rec.kind !== "delivery")) return fail("Send the parts in order.", 400);
      const body = await req.arrayBuffer();
      if (body.byteLength > PART_BYTES) return fail("Parts can be up to 32 MB.", 413);
      const kept = (v: number[]) => (rec.kind === "delivery" ? withPart(v, part, 0) : v.slice(0, part));
      const used = Object.entries(rec.files).reduce((s, [n, v]) => s + totalSize(n === name ? kept(v) : v), 0);
      if (used + body.byteLength > rec.size + 1024) return fail("More than this link said it would hold.", 413);
      await store.putPart(id, name, part, body);
      return json({ ok: true });
    }
    if (req.method === "GET") {
      if (!rec.ready && !owner) return fail("Not found", 404);
      const sizes = rec.files[name] ?? [];
      const size = totalSize(sizes);
      if (!size) return fail("Not found", 404);
      // The viewer reads long review copies a stretch at a time as they play.
      const asked = req.headers.get("range");
      const range = parseRange(asked, size);
      if (asked && !range) return new Response(null, { status: 416, headers: { ...cors, "content-range": `bytes */${size}` } });
      const [start, end] = range ?? [0, size];
      const body = await store.getPieces(id, name, piecesOf(sizes, start, end));
      if (!body) return fail("Not found", 404);
      const headers: Record<string, string> = {
        ...cors,
        "content-type": "application/octet-stream",
        "content-length": String(end - start),
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=3600"
      };
      if (range) headers["content-range"] = `bytes ${start}-${end - 1}/${size}`;
      return new Response(body, { status: range ? 206 : 200, headers });
    }
  }

  if (parts[3] === "opens") {
    if (!rec.ready) return fail("Not found", 404);
    if (req.method === "POST") {
      await store.addOpen(id);
      return json({ ok: true });
    }
    // For the team only: the computer that made the link, or one with the project's folder.
    if (req.method === "GET") {
      if (!owner && !(rec.team && same(bearer(req), rec.team))) return fail("Not yours", 403);
      return json({ opens: rec.opens ?? null });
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

/** One account's links and their sizes, kept until each link is gone (or a day past its end, whatever happened to it). */
export type Held = Record<string, { size: number; until: number }>;

export function heldBytes(held: Held, now: number): number {
  return Object.values(held).reduce((t, h) => t + (h.until > now ? h.size : 0), 0);
}

/** Add a link if the account has room for it. */
export function hold(held: Held, id: string, size: number, expires: number, cap: number, now: number): { ok: boolean; used: number; held: Held } {
  const kept: Held = Object.fromEntries(Object.entries(held).filter(([k, h]) => h.until > now && k !== id));
  const used = heldBytes(kept, now);
  if (used + size > cap) return { ok: false, used, held: kept };
  return { ok: true, used: used + size, held: { ...kept, [id]: { size, until: expires + 86_400_000 } } };
}

/** Everything in memory: the dev server and tests. */
export class MemoryStore implements ShareStore {
  accounts = new Map<string, Held>();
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
    r.files[name] = withPart(r.files[name], part, body.byteLength);
  }
  async getPieces(id: string, name: string, pieces: Piece[]) {
    const out = new Uint8Array(pieces.reduce((a, p) => a + p.length, 0));
    let at = 0;
    for (const p of pieces) {
      const b = this.blobs.get(`${id}/${name}/${p.part}`);
      if (!b) return null;
      out.set(new Uint8Array(b, p.offset, p.length), at);
      at += p.length;
    }
    return out.buffer;
  }
  async reserve(rec: ShareRecord, cap: number) {
    const now = Date.now();
    const next = accountsOf(rec).map((a) => ({ a, ...hold(this.accounts.get(a) ?? {}, rec.id, rec.size, rec.expires, cap, now) }));
    const full = next.find((n) => !n.ok);
    if (full) return { ok: false, used: full.used };
    for (const n of next) this.accounts.set(n.a, n.held);
    return { ok: true, used: Math.max(0, ...next.map((n) => n.used)) };
  }
  async used(account: string) {
    return heldBytes(this.accounts.get(account) ?? {}, Date.now());
  }
  async remove(id: string) {
    const rec = this.recs.get(id);
    for (const a of rec ? accountsOf(rec) : []) delete this.accounts.get(a)?.[id];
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
  async addGot(id: string) {
    const r = this.recs.get(id);
    if (r) r.got = { count: (r.got?.count ?? 0) + 1, last: Date.now() };
  }
  async addOpen(id: string) {
    const r = this.recs.get(id);
    if (r) r.opens = opened(r.opens, Date.now());
  }
  /** Take down expired links (the Worker does this with an alarm per link). */
  async sweep(now = Date.now()) {
    for (const [id, r] of this.recs) if (r.expires <= now) await this.remove(id);
  }
}
