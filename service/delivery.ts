import type { ShareRecord, ShareStore } from "./core";
import { ID, isLive, parseRange, piecesOf, totalSize } from "./core.js";

// Deliveries: files a client downloads, with nothing to review. The same
// links, storage and rules as client links (core.ts), except that parts may
// arrive in any order, and a sender can ask for a plain link that any
// download tool can use. A plain delivery's files aren't sealed.

const MAX_FILES = 200;

/** What a request to make a link says about a delivery: {} for a review link, null when it makes no sense. */
export function deliveryOf(b: { kind?: unknown; plain?: unknown; password?: unknown }): Pick<ShareRecord, "kind" | "plain"> | null {
  if (b.kind === undefined) return b.plain === undefined ? {} : null;
  if (b.kind !== "delivery") return null;
  if (b.plain === undefined) return { kind: "delivery" };
  // A password works by sealing, so there's no such thing as a plain link with one.
  if (b.password || !Array.isArray(b.plain) || !b.plain.length || b.plain.length > MAX_FILES) return null;
  // eslint-disable-next-line no-control-regex
  if (!b.plain.every((n) => typeof n === "string" && n.length > 0 && n.length <= 255 && !/[/\\\u0000-\u001f\u007f]/.test(n))) return null;
  return { kind: "delivery", plain: b.plain as string[] };
}

/** A file's part sizes with this one set. Parts not here yet are 0. */
export function withPart(sizes: number[] | undefined, part: number, size: number): number[] {
  return Array.from({ length: Math.max(sizes?.length ?? 0, part + 1) }, (_, i) => (i === part ? size : sizes?.[i] || 0));
}

/** Every byte its sender said there would be is here. */
export function isWhole(rec: ShareRecord): boolean {
  const all = Object.values(rec.files);
  return all.every((parts) => parts.every((n) => n > 0)) && all.reduce((t, parts) => t + totalSize(parts), 0) === rec.size;
}

const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

const text = (t: string, status: number) => new Response(`${t}\n`, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** `/get/<id>/<n>/<name>`: file n of a plain delivery, for browsers and download tools (byte ranges, HEAD, If-Range). */
export async function handlePlain(req: Request, store: ShareStore, now = Date.now()): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return text("Not allowed", 405);
  const [, id, n] = new URL(req.url).pathname.split("/").filter(Boolean);
  if (!id || !ID.test(id) || !/^\d{1,4}$/.test(n ?? "")) return text("Not found", 404);
  const rec = await store.get(id);
  const name = rec?.plain?.[Number(n)];
  if (!rec?.ready || !name) return text("Not found", 404);
  if (!isLive(rec, now)) return text("This link has expired.", 410);
  const file = `data.${Number(n)}`;
  const sizes = rec.files[file] ?? [];
  const size = totalSize(sizes);
  const etag = `"${id}-${Number(n)}"`;
  const headers: Record<string, string> = {
    "content-type": "application/octet-stream",
    "content-disposition": attachment(name),
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex",
    "cache-control": "private, no-transform",
    "accept-ranges": "bytes",
    etag,
    "last-modified": new Date(rec.createdAt).toUTCString()
  };
  // A tool carrying on asks "from here, if it's still the same file". A link's files never change.
  const ifRange = req.headers.get("if-range");
  const asked = !ifRange || ifRange === etag || ifRange === headers["last-modified"] ? req.headers.get("range") : null;
  const range = parseRange(asked, size);
  if (!range && asked && Number(/^bytes=(\d+)-\d*$/.exec(asked.trim())?.[1] ?? -1) >= size) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
  const [start, end] = range ?? [0, size];
  headers["content-length"] = String(end - start);
  if (range) headers["content-range"] = `bytes ${start}-${end - 1}/${size}`;
  const status = range ? 206 : 200;
  if (req.method === "HEAD" || !size) return new Response(null, { status, headers });
  const body = await store.getPieces(id, file, piecesOf(sizes, start, end));
  return body ? new Response(body, { status, headers }) : text("Not found", 404);
}
