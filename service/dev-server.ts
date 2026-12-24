import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { handlePlain } from "./delivery.js";
import { handleApi, LiveHub, MemoryStore, viewerPage } from "./core.js";

// The review service on this computer, for development and the e2e tests:
// `npm run dev:service`. Same rules as the Worker, kept in memory. It serves
// the client viewer from dist-viewer/ (`npm run build:viewer` first).
// Anyone can make links here unless ACCOUNTS_KEY is set.

const port = Number(process.env.PORT ?? 8790);
const viewerDir = resolve(process.env.VIEWER_DIR ?? "dist-viewer");
const store = new MemoryStore();
const hub = new LiveHub();
const env = { accountsKey: process.env.ACCOUNTS_KEY || undefined, teamCap: process.env.TEAM_CAP_GB ? Number(process.env.TEAM_CAP_GB) * 1024 ** 3 : undefined };

const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };

async function staticFile(path: string): Promise<{ body: Buffer; type: string } | null> {
  const full = normalize(join(viewerDir, path));
  if (!full.startsWith(viewerDir)) return null;
  try {
    return { body: await readFile(full), type: types[extname(full)] ?? "application/octet-stream" };
  } catch {
    return null;
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (url.pathname.startsWith("/get/")) {
      const out = await handlePlain(new Request(url, { method: req.method, headers: req.headers as Record<string, string> }), store);
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" ? undefined : Buffer.concat(chunks);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      const out = await handleApi(new Request(url, { method: req.method, headers, body }), store, env);
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
      return;
    }
    if (/^\/[sd]\/[A-Za-z0-9_-]{16}\/?$/.test(url.pathname)) {
      const page = await staticFile("viewer.html");
      if (!page) {
        res.writeHead(503, { "content-type": "text/plain" }).end("Build the viewer first: npm run build:viewer\n");
        return;
      }
      const out = viewerPage(page.body.toString());
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(await out.text());
      return;
    }
    const file = url.pathname !== "/" ? await staticFile(url.pathname) : null;
    if (!file) {
      res.writeHead(url.pathname === "/" ? 200 : 404, { "content-type": "text/plain" }).end("Cerno review service (dev)\n");
      return;
    }
    res.writeHead(200, { "content-type": file.type }).end(file.body);
  } catch (e) {
    console.error(e);
    res.writeHead(500).end();
  }
});

const wss = new WebSocketServer({ server });
wss.on("connection", (ws: WebSocket, req) => {
  const m = /^\/live\/([0-9a-f]{32})$/.exec(req.url ?? "");
  if (!m) {
    ws.close(4004, "No such room");
    return;
  }
  const room = hub.join(m[1], { send: (d) => ws.readyState === ws.OPEN && ws.send(d) });
  ws.on("message", (d, binary) => {
    if (!binary) room.message(d.toString());
  });
  ws.on("close", () => room.leave());
});

setInterval(() => void store.sweep(), 60_000).unref();

server.listen(port, "127.0.0.1", () => console.log(`Cerno review service (dev) on http://127.0.0.1:${port}`));
