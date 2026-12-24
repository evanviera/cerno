import { DurableObject } from "cloudflare:workers";
import type { Held, NoteBox, Piece, ShareRecord, ShareStore } from "./core";
import { handlePlain, withPart } from "./delivery.js";
import { accountsOf, handleApi, heldBytes, hold, MAX_LIVE_MSG, MAX_NOTES, opened, ROOM, UNFINISHED_MS, viewerPage } from "./core.js";

// Cerno's review service on Cloudflare (review.forme.md):
//   /live/<room>  live sessions: one Durable Object per room, WebSocket hibernation, nothing kept
//   /api/...      client links: one Durable Object per link (record + sealed notes), files in R2
//                 (and one per team and per person, for how much their links hold)
//   /s/<id>       the viewer page (static assets built from viewer.html), and /d/<id> for a delivery
//   /get/<id>/... a delivery's plain link, when its sender asked for one
// Every link takes itself down at its expiry with a Durable Object alarm, and
// so does one whose upload was never finished, after a day.
// Deploy: see service/README.md.

interface Env {
  LIVE: DurableObjectNamespace<LiveRoom>;
  SHARES: DurableObjectNamespace<ShareBox>;
  LEDGER: DurableObjectNamespace<Ledger>;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  /** The Forme account service, whose key checks who made a link (wrangler.toml [vars]). */
  ACCOUNTS_URL?: string;
  /** Pin the account service's public key instead of fetching it (optional). */
  ACCOUNTS_KEY?: string;
  /** GB one team's links may hold together (wrangler.toml [vars]); core.ts has the default. */
  TEAM_CAP_GB?: string;
}

const LIVE_PATH = /^\/live\/([0-9a-f]{32})$/;
const VIEW_PATH = /^\/[sd]\/([A-Za-z0-9_-]{16})\/?$/;

let accountsKey: Promise<string | undefined> | null = null;
function accountKey(env: Env): Promise<string | undefined> {
  if (env.ACCOUNTS_KEY) return Promise.resolve(env.ACCOUNTS_KEY);
  if (!env.ACCOUNTS_URL) return Promise.resolve(undefined);
  accountsKey ??= fetch(`${env.ACCOUNTS_URL.replace(/\/$/, "")}/auth/key`, { headers: { "user-agent": "cerno-review/1.0" } })
    .then((r) => r.json() as Promise<{ key?: string }>)
    .then((d) => {
      if (!d.key || !/^[0-9a-f]{64}$/.test(d.key)) throw new Error("no key");
      return d.key;
    })
    .catch((e) => {
      accountsKey = null; // try again next time
      throw e;
    });
  return accountsKey;
}

function box(env: Env, id: string) {
  return env.SHARES.get(env.SHARES.idFromName(id));
}

function ledger(env: Env, account: string) {
  return env.LEDGER.get(env.LEDGER.idFromName(account));
}

/** Records and notes in the link's Durable Object, files straight to and from R2. */
function store(env: Env): ShareStore {
  return {
    get: (id) => box(env, id).get(),
    create: (rec) => box(env, rec.id).create(rec),
    setReady: (id) => box(env, id).setReady(),
    async putPart(id, name, part, body) {
      await env.FILES.put(`${id}/${name}/${part}`, body);
      // Taken down while this part was on its way: nothing would ever delete it.
      if (!(await box(env, id).setPart(name, part, body.byteLength))) await env.FILES.delete(`${id}/${name}/${part}`);
    },
    async getPieces(id, name, pieces) {
      const open = async (p: Piece) => (await env.FILES.get(`${id}/${name}/${p.part}`, { range: { offset: p.offset, length: p.length } }))?.body ?? null;
      const first = pieces.length ? await open(pieces[0]) : null;
      if (!first || pieces.length === 1) return first;
      // The runtime moves the bytes, so a whole master costs next to no CPU time.
      const { readable, writable } = new FixedLengthStream(pieces.reduce((t, p) => t + p.length, 0));
      void (async () => {
        await first.pipeTo(writable, { preventClose: true });
        for (const p of pieces.slice(1)) {
          const next = await open(p);
          if (!next) throw new Error("missing part");
          await next.pipeTo(writable, { preventClose: true });
        }
        await writable.close();
      })().catch((e) => writable.abort(e).catch(() => {}));
      return readable;
    },
    async reserve(rec, cap) {
      const got: string[] = [];
      let used = 0;
      for (const a of accountsOf(rec)) {
        const r = await ledger(env, a).reserve(rec.id, rec.size, rec.expires, cap);
        if (!r.ok) {
          for (const g of got) await ledger(env, g).release(rec.id);
          return r;
        }
        got.push(a);
        used = Math.max(used, r.used);
      }
      return { ok: true, used };
    },
    used: (account) => ledger(env, account).used(),
    remove: (id) => box(env, id).destroy(),
    addNote: (id, b, team) => box(env, id).addNote(b, team),
    notes: (id, after) => box(env, id).notes(after),
    addGot: (id) => box(env, id).addGot(),
    addOpen: (id) => box(env, id).addOpen()
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const live = LIVE_PATH.exec(url.pathname);
    if (live) {
      if (request.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
      return env.LIVE.get(env.LIVE.idFromName(live[1])).fetch(request);
    }
    if (url.pathname.startsWith("/api/")) {
      let key: string | undefined;
      try {
        key = await accountKey(env);
      } catch {
        if (request.method === "POST" && url.pathname === "/api/shares")
          return Response.json({ error: "Sign-in is down for a moment. Try again soon." }, { status: 503, headers: { "access-control-allow-origin": "*" } });
      }
      const gb = Number(env.TEAM_CAP_GB);
      return handleApi(request, store(env), { accountsKey: key, teamCap: gb > 0 ? gb * 1024 ** 3 : undefined });
    }
    if (url.pathname.startsWith("/get/")) return handlePlain(request, store(env));
    if (VIEW_PATH.test(url.pathname)) {
      const page = await env.ASSETS.fetch(new Request(new URL("/viewer.html", url)));
      return viewerPage(await page.text());
    }
    if (url.pathname === "/")
      return new Response("Cerno review service. It forwards sealed live messages and holds sealed review links until they expire.\n", { headers: { "content-type": "text/plain" } });
    return env.ASSETS.fetch(request);
  }
};

/** A live room: forward each sealed message to everyone else in the room. Keeps nothing. */
export class LiveRoom extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    if (!ROOM.test(LIVE_PATH.exec(new URL(request.url).pathname)?.[1] ?? "")) return new Response("Not found", { status: 404 });
    if (this.ctx.getWebSockets().length >= 64) return new Response("This session is full.", { status: 429 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== "string" || data.length > MAX_LIVE_MSG) return;
    for (const other of this.ctx.getWebSockets()) {
      if (other === ws) continue;
      try {
        other.send(data);
      } catch {
        // gone
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code, "bye");
    } catch {
      // already closed
    }
  }
}

const noteKey = (seq: number) => `n:${String(seq).padStart(8, "0")}`;

/** One client link: its record and its sealed notes. Its alarm takes it down at expiry. */
export class ShareBox extends DurableObject<Env> {
  async get(): Promise<ShareRecord | null> {
    return (await this.ctx.storage.get<ShareRecord>("rec")) ?? null;
  }

  async create(rec: ShareRecord): Promise<boolean> {
    if (await this.get()) return false;
    await this.ctx.storage.put("rec", rec);
    await this.ctx.storage.setAlarm(Math.min(rec.expires, Date.now() + UNFINISHED_MS));
    return true;
  }

  async setReady(): Promise<void> {
    const rec = await this.get();
    if (!rec) return;
    await this.ctx.storage.put("rec", { ...rec, ready: true });
    await this.ctx.storage.setAlarm(rec.expires);
  }

  async setPart(name: string, part: number, size: number): Promise<boolean> {
    const rec = await this.get();
    if (!rec) return false;
    await this.ctx.storage.put("rec", { ...rec, files: { ...rec.files, [name]: withPart(rec.files[name], part, size) } });
    if (!rec.ready) await this.ctx.storage.setAlarm(Math.min(rec.expires, Date.now() + UNFINISHED_MS));
    return true;
  }

  async addGot(): Promise<void> {
    const rec = await this.get();
    if (rec) await this.ctx.storage.put("rec", { ...rec, got: { count: (rec.got?.count ?? 0) + 1, last: Date.now() } });
  }

  async addOpen(): Promise<void> {
    const rec = await this.get();
    if (rec) await this.ctx.storage.put("rec", { ...rec, opens: opened(rec.opens, Date.now()) });
  }

  async addNote(b: string, team: boolean): Promise<number | null> {
    const seq = ((await this.ctx.storage.get<number>("seq")) ?? 0) + 1;
    if (seq > MAX_NOTES) return null;
    await this.ctx.storage.put({ seq, [noteKey(seq)]: team ? { b, t: 1 } : { b } });
    return seq;
  }

  async notes(after: number): Promise<NoteBox[]> {
    const list = await this.ctx.storage.list<{ b: string; t?: 1 }>({ prefix: "n:", start: noteKey(after + 1), limit: 500 });
    return [...list].map(([k, v]) => (v.t ? { seq: Number(k.slice(2)), box: v.b, team: true } : { seq: Number(k.slice(2)), box: v.b }));
  }

  async destroy(): Promise<void> {
    const rec = await this.get();
    if (rec) {
      let cursor: string | undefined;
      do {
        const page = await this.env.FILES.list({ prefix: `${rec.id}/`, cursor });
        if (page.objects.length) await this.env.FILES.delete(page.objects.map((o) => o.key));
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      for (const a of accountsOf(rec)) await ledger(this.env, a).release(rec.id);
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async alarm(): Promise<void> {
    await this.destroy();
  }
}

/** How much one team's (or one person's) links hold together: each link's size, until it's gone. */
export class Ledger extends DurableObject<Env> {
  private async held(): Promise<Held> {
    return (await this.ctx.storage.get<Held>("held")) ?? {};
  }

  async reserve(id: string, size: number, expires: number, cap: number): Promise<{ ok: boolean; used: number }> {
    const r = hold(await this.held(), id, size, expires, cap, Date.now());
    if (r.ok) await this.ctx.storage.put("held", r.held);
    return { ok: r.ok, used: r.used };
  }

  async release(id: string): Promise<void> {
    const { [id]: _gone, ...rest } = await this.held();
    if (Object.keys(rest).length) await this.ctx.storage.put("held", rest);
    else await this.ctx.storage.deleteAll();
  }

  async used(): Promise<number> {
    return heldBytes(await this.held(), Date.now());
  }
}
