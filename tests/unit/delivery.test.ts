import { beforeEach, describe, expect, it } from "vitest";
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { handleApi, MemoryStore } from "../../service/core.js";
import { handlePlain } from "../../service/delivery.js";
import { CHUNK, openFile, sealChunks, sealedSize, sealFile } from "../../src/lib/seal.js";
import { PART_CHUNKS, partRange, partsOf, plainUrl, readDelivery } from "../../src/lib/delivery.js";
import { Sender } from "../../src/lib/sender.js";
import { bytesHere, chunksOf, Damaged, LinkGone, transfer, type Store } from "../../src/viewer/transfer.js";

const secret = bytesToHex(randomBytes(32));
const bytesOf = (n: number) => Uint8Array.from({ length: n }, (_, i) => Math.imul(i, 2654435761) >>> 24);
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
const tick = () => new Promise((r) => setTimeout(r, 5));

/** A file of a bit over two parts, sealed. */
const SIZE = 2 * PART_CHUNKS * CHUNK + 1234;
const plain = bytesOf(SIZE);

let store: MemoryStore;
/** Runs before each request; may answer it instead. */
let meddle: (req: Request) => Response | undefined | Promise<Response | undefined>;
const service = "http://svc";

beforeEach(() => {
  store = new MemoryStore();
  meddle = () => undefined;
  const kept = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) },
    fetch: async (url: string, init?: RequestInit) => {
      const req = new Request(url, init);
      return (await meddle(req.clone() as Request)) ?? (new URL(url).pathname.startsWith("/get/") ? handlePlain(req, store) : handleApi(req, store, {}));
    }
  });
});

const backend = (over: object = {}) => ({ readPicked: async (_id: string, at: number, n: number) => plain.slice(at, at + n), forgetPicked: async () => {}, deviceSecret: async () => secret, ...over });
const options = (over: object = {}) => ({ title: "Master", from: "Evan", note: "", files: [{ id: "m", path: "/m.mov", name: "Mäster 'v2'.mov", size: SIZE, mtime: 1, local: true }], days: 3, password: "", plain: false, ...over });
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 2000 && !ok(); i += 1) await tick();
  expect(ok()).toBe(true);
};
const linkOf = (url: string) => {
  const [, id, key] = /\/d\/([A-Za-z0-9_-]{16})#([0-9a-f]{64})$/.exec(url)!;
  return { id, key };
};

function memory(size: number): Store & { bytes: Uint8Array } {
  const bytes = new Uint8Array(size);
  return { bytes, have: new Uint8Array(chunksOf(size)), write: (at, b) => bytes.set(b, at), commit() {} };
}

describe("sealing a part at a time", () => {
  it("makes the same kind of file as sealing it whole, the same way every time", async () => {
    const key = randomBytes(32);
    const base = randomBytes(8);
    for (const size of [1, CHUNK, CHUNK + 1, SIZE]) {
      const file = plain.subarray(0, size);
      const parts = await Promise.all(Array.from({ length: partsOf(size) }, (_, i) => sealChunks(file.subarray(...partRange(size, i)), i * PART_CHUNKS, size, key, "data.0", base)));
      const whole = new Uint8Array(Buffer.concat(parts));
      expect(whole.length).toBe(sealedSize(size));
      expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(32 * CHUNK);
      expect(same(await openFile(whole, key, "data.0"), file)).toBe(true);
      await expect(openFile(whole, key, "data.1")).rejects.toThrow();
      expect(same(await sealChunks(file.subarray(...partRange(size, 0)), 0, size, key, "data.0", base), parts[0])).toBe(true);
    }
  });
});

describe("sending", () => {
  it("sends sealed files a client can open with the link, and hears when they have them", async () => {
    const s = new Sender(backend(), () => 1);
    const d = await s.send(service, options({ password: "tern", note: "Here it is" }), null);
    await until(() => s.state.list[0].state === "ready");
    const { id, key } = linkOf(d.url);
    await expect(readDelivery(service, id, key, "nope")).rejects.toThrow("password");
    const { manifest, key: content } = await readDelivery(service, id, key, "tern");
    expect(manifest).toMatchObject({ title: "Master", from: "Evan", note: "Here it is", plain: false, files: [{ size: SIZE }] });
    const got = memory(SIZE);
    await transfer(`${service}/api/shares/${id}/files/data.0`, content, "data.0", SIZE, got, { progress() {}, waiting() {} }, new AbortController().signal);
    expect(same(got.bytes, plain)).toBe(true);
    // Nothing readable on the service: no names, no plain link.
    expect(JSON.stringify([...store.recs.values()])).not.toContain("ster");
    expect((await fetch(plainUrl(service, id, 0, "x"))).status).toBe(404);
    await fetch(`${service}/api/shares/${id}/got`, { method: "POST" });
    await s.refresh();
    expect(s.state.list[0].got?.count).toBe(1);
  });

  it("rides out a lost connection, and carries on after a restart with only the missing parts", async () => {
    let puts = 0;
    let down = false;
    meddle = (req) => {
      if (down) throw new TypeError("offline");
      if (req.method === "PUT" && ++puts === 2) down = true; // the second part makes it, its answer too, then nothing
      return undefined;
    };
    const first = new Sender(backend(), () => 5);
    const d = await first.send(service, options(), null);
    await until(() => !!first.state.now?.waiting);
    const have = () => (store.recs.get(d.id)!.files["data.0"] ?? []).filter(Boolean).length;
    expect(have()).toBeGreaterThan(0);
    expect(have()).toBeLessThan(partsOf(SIZE));

    // Cerno closes here: its sender never gets through again.
    const before = have();
    const again = new Sender(backend());
    down = false;
    puts = 10;
    first.state = { list: [], now: null };
    first["stops"].forEach((c) => c.abort());
    await again.run();
    expect(again.state.list[0].state).toBe("ready");
    expect(puts - 10).toBe(partsOf(SIZE) - before + 1); // and the manifest
    const { id, key } = linkOf(d.url);
    const got = memory(SIZE);
    await transfer(`${service}/api/shares/${id}/files/data.0`, (await readDelivery(service, id, key)).key, "data.0", SIZE, got, { progress() {}, waiting() {} }, new AbortController().signal);
    expect(same(got.bytes, plain)).toBe(true);
  });

  it("stops, and leaves nothing behind, when a file changes or the person stops it", async () => {
    const changed = new Sender(backend({ readPicked: async () => Promise.reject(new Error("Master.mov changed while it was being sent.")) }), () => 1);
    await changed.send(service, options(), null);
    await until(() => changed.state.list[0].state === "failed");
    expect(changed.state.list[0].error).toContain("changed");
    await until(() => store.recs.size === 0);

    meddle = async (req) => {
      if (req.method === "PUT") await tick();
      return undefined;
    };
    localStorage.setItem("cerno:deliveries", "[]");
    const s = new Sender(backend(), () => 1);
    const d = await s.send(service, options(), null);
    await s.remove(d.id);
    await until(() => !s.state.now);
    expect(s.state.list).toEqual([]);
    expect(store.recs.size).toBe(0);
  });
});

describe("the service, for deliveries", () => {
  it("won't open one with parts missing", async () => {
    let skipped = false;
    meddle = (req) => (req.method === "PUT" && req.url.endsWith("data.0?part=1") ? ((skipped = true), Response.json({ ok: true })) : undefined);
    const s = new Sender(backend(), () => 1);
    await s.send(service, options(), null);
    await until(() => s.state.list[0].state === "failed");
    expect(skipped).toBe(true);
    expect(s.state.list[0].error).toContain("missing");
  });

  it("serves a plain link the way browsers and download tools expect", async () => {
    const s = new Sender(backend(), () => 1);
    const d = await s.send(service, options({ plain: true }), null);
    await until(() => s.state.list[0].state === "ready");
    const url = plainUrl(service, d.id, 0, d.files[0].name);
    const head = await fetch(url, { method: "HEAD" });
    expect(Object.fromEntries(head.headers)).toMatchObject({ "accept-ranges": "bytes", "content-length": String(SIZE), "x-content-type-options": "nosniff" });
    expect(head.headers.get("content-disposition")).toBe(`attachment; filename="M_ster 'v2'.mov"; filename*=UTF-8''M%C3%A4ster%20%27v2%27.mov`);
    expect(same(new Uint8Array(await (await fetch(url)).arrayBuffer()), plain)).toBe(true);
    const etag = head.headers.get("etag")!;
    const rest = await fetch(url, { headers: { range: `bytes=${SIZE - 5}-`, "if-range": etag } });
    expect([rest.status, rest.headers.get("content-range")]).toEqual([206, `bytes ${SIZE - 5}-${SIZE - 1}/${SIZE}`]);
    expect(same(new Uint8Array(await rest.arrayBuffer()), plain.slice(-5))).toBe(true);
    expect((await fetch(url, { headers: { range: "bytes=5-", "if-range": '"other"' } })).status).toBe(200);
    expect((await fetch(url, { headers: { range: `bytes=${SIZE}-` } })).status).toBe(416);
    expect((await fetch(plainUrl(service, d.id, 1, "x"))).status).toBe(404);
    expect((await handlePlain(new Request(url), store, Date.now() + 4 * 86_400_000)).status).toBe(410);
  });

  it("has no plain links with a password, and keeps review links as they were", async () => {
    const { deliveryOf } = await import("../../service/delivery.js");
    expect(deliveryOf({})).toEqual({});
    expect(deliveryOf({ kind: "delivery", plain: ["a.mov"], password: true })).toBeNull();
    expect(deliveryOf({ plain: ["a.mov"] })).toBeNull();
    for (const bad of ["", "a/b", "a\nb", 5, "x".repeat(300)]) expect(deliveryOf({ kind: "delivery", plain: [bad] })).toBeNull();
  });
});

describe("downloading", () => {
  const key = randomBytes(32);
  const url = `${service}/file`;
  let sealed: Uint8Array;
  const serve = (req: Request) => {
    const [a, b] = /bytes=(\d+)-(\d+)/.exec(req.headers.get("range")!)!.slice(1).map(Number);
    return { a, b, ok: () => new Response(sealed.slice(a, b + 1), { status: 206 }) };
  };
  /** The first `n` bytes, and then the connection drops. */
  const cut = (bytes: Uint8Array, n: number) => {
    let sent = false;
    return new Response(new ReadableStream({ pull: (c) => (sent ? c.error(new TypeError("dropped")) : (c.enqueue(bytes.slice(0, n)), void (sent = true))) }), { status: 206 });
  };
  const go = (s: Store, over: object = {}, signal = new AbortController().signal, hooks = { progress() {}, waiting() {} }) => transfer(url, key, "data.0", SIZE, s, hooks, signal, { pause: () => 1, ...over });
  beforeEach(async () => {
    sealed ??= await sealFile(plain, key, "data.0");
  });

  it("carries on from the last good piece when the connection keeps dropping", async () => {
    let n = 0;
    meddle = (req) => {
      const { a, b, ok } = serve(req);
      return ++n % 3 && b - a > 100 ? cut(sealed.slice(a, b + 1), 5.5 * CHUNK) : ok();
    };
    const s = memory(SIZE);
    const said: number[] = [];
    await go(s, {}, undefined, { progress: (d: number) => void said.push(d), waiting() {} } as never);
    expect(same(s.bytes, plain)).toBe(true);
    expect(said[said.length - 1]).toBe(SIZE);
    expect(said.every((d, i) => !i || d >= said[i - 1])).toBe(true);
    expect(n).toBeGreaterThan(4);
  });

  it("asks only for what's missing on a later visit", async () => {
    const s = memory(SIZE);
    const stop = new AbortController();
    meddle = (req) => serve(req).ok();
    await expect(go(s, { lanes: 1 }, stop.signal, { progress: (d: number) => d > 10 * CHUNK && stop.abort(), waiting() {} } as never)).rejects.toThrow();
    const had = bytesHere(s.have, SIZE);
    expect(had).toBeGreaterThan(10 * CHUNK);
    expect(had).toBeLessThan(SIZE);
    let asked = 0;
    meddle = (req) => {
      const r = serve(req);
      asked += r.b - r.a + 1;
      return r.ok();
    };
    await go(s);
    expect(same(s.bytes, plain)).toBe(true);
    expect(asked).toBeLessThan(SIZE - had + 100 * 16 + 100);
  });

  it("notices a connection that goes quiet, says so, and gets going again", async () => {
    let quiet = true;
    const said: boolean[] = [];
    meddle = (req) => {
      const { a, ok } = serve(req);
      if (quiet && a > 0) return new Response(new ReadableStream({ start: (c) => req.signal.addEventListener("abort", () => c.error(new TypeError("aborted"))) }), { status: 206 });
      return ok();
    };
    setTimeout(() => (quiet = false), 600);
    const s = memory(SIZE);
    await go(s, { silent: 250 }, undefined, { progress() {}, waiting: (on: boolean) => void said.push(on) } as never);
    expect(same(s.bytes, plain)).toBe(true);
    expect(said.at(-1) ?? false).toBe(false);
  });

  it("gets a piece again that arrived wrong, and gives up on a file that's damaged for good", async () => {
    let bad = 1;
    meddle = (req) => {
      const { a, b } = serve(req);
      const bytes = sealed.slice(a, b + 1);
      if (b - a > 100 && bad-- > 0) bytes[500] ^= 1;
      return new Response(bytes, { status: 206 });
    };
    const s = memory(SIZE);
    await go(s);
    expect(same(s.bytes, plain)).toBe(true);
    bad = Infinity;
    await expect(go(memory(SIZE))).rejects.toBeInstanceOf(Damaged);
  });

  it("stops when the link is over", async () => {
    let n = 0;
    meddle = (req) => (++n > 2 ? new Response(null, { status: 410 }) : serve(req).ok());
    await expect(go(memory(SIZE))).rejects.toBeInstanceOf(LinkGone);
  });
});
