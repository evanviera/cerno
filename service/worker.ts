import { DurableObject } from "cloudflare:workers";
import type { NoteBox, ShareRecord, ShareStore } from "./core";
import { handleApi, MAX_LIVE_MSG, MAX_NOTES, ROOM, viewerPage } from "./core.js";

// Cerno's review service on Cloudflare (review.forme.md):
//   /live/<room>  live sessions: one Durable Object per room, WebSocket hibernation, nothing kept
//   /api/...      client links: one Durable Object per link (record + sealed notes), files in R2
//   /s/<id>       the viewer page (static assets built from viewer.html)
// Every link takes itself down at its expiry with a Durable Object alarm.
// Deploy: see service/README.md.

interface Env {
  LIVE: DurableObjectNamespace<LiveRoom>;
  SHARES: DurableObjectNamespace<ShareBox>;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  /** The Forme account service, whose key checks who made a link (wrangler.toml [vars]). */
  ACCOUNTS_URL?: string;
  /** Pin the account service's public key instead of fetching it (optional). */
  ACCOUNTS_KEY?: string;
}

const LIVE_PATH = /^\/live\/([0-9a-f]{32})$/;
const VIEW_PATH = /^\/s\/([A-Za-z0-9_-]{16})\/?$/;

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

/** Records and notes in the link's Durable Object, files straight to and from R2. */
function store(env: Env): ShareStore {
  return {
    get: (id) => box(env, id).get(),
    create: (rec) => box(env, rec.id).create(rec),
    setReady: (id) => box(env, id).setReady(),
    async putPart(id, name, part, body) {
      await env.FILES.put(`${id}/${name}/${part}`, body);
      await box(env, id).setPart(name, part, body.byteLength);
    },
    async getFile(id, name, parts) {
      if (parts === 1) return (await env.FILES.get(`${id}/${name}/0`))?.body ?? null;
      const first = await env.FILES.head(`${id}/${name}/0`);
      if (!first) return null;
      let i = 0;
      return new ReadableStream({
        async pull(ctrl) {
          if (i >= parts) return ctrl.close();
          const obj = await env.FILES.get(`${id}/${name}/${i++}`);
          if (!obj) return ctrl.error(new Error("missing part"));
          const reader = obj.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            ctrl.enqueue(value);
          }
        }
      });
    },
    remove: (id) => box(env, id).destroy(),
    addNote: (id, b, team) => box(env, id).addNote(b, team),
    notes: (id, after) => box(env, id).notes(after)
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
        if (request.method === "POST" && url.pathname === "/api/shares") return Response.json({ error: "Sign-in is down for a moment. Try again soon." }, { status: 503, headers: { "access-control-allow-origin": "*" } });
      }
      return handleApi(request, store(env), { accountsKey: key });
    }
    if (VIEW_PATH.test(url.pathname)) {
      const page = await env.ASSETS.fetch(new Request(new URL("/viewer.html", url)));
      return viewerPage(await page.text());
    }
    if (url.pathname === "/") return new Response("Cerno review service. It forwards sealed live messages and holds sealed review links until they expire.\n", { headers: { "content-type": "text/plain" } });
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
    await this.ctx.storage.setAlarm(rec.expires);
    return true;
  }

  async setReady(): Promise<void> {
    const rec = await this.get();
    if (rec) await this.ctx.storage.put("rec", { ...rec, ready: true });
  }

  async setPart(name: string, part: number, size: number): Promise<void> {
    const rec = await this.get();
    if (!rec) return;
    const sizes = [...(rec.files[name] ?? [])];
    sizes[part] = size;
    await this.ctx.storage.put("rec", { ...rec, files: { ...rec.files, [name]: sizes } });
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
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async alarm(): Promise<void> {
    await this.destroy();
  }
}
