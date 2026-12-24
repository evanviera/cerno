import { describe, expect, it } from "vitest";
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { handleApi, hold, MemoryStore, parseRange, PART_BYTES, piecesOf } from "../../service/core.js";
import { attestationBytes, signText } from "../../src/lib/account.js";
import { publicKey } from "../../src/lib/events.js";

const base = "http://svc";
const secret = bytesToHex(randomBytes(32));
const device = publicKey(secret);

function call(store: MemoryStore, path: string, init: RequestInit = {}, env = {}, now = Date.now()) {
  return handleApi(new Request(`${base}${path}`, init), store, env, now);
}

async function make(store: MemoryStore, opts: { size?: number; att?: unknown; env?: object; now?: number; id?: string; team?: string } = {}) {
  const id = opts.id ?? "AAAAAAAAAAAAAAA1";
  const now = opts.now ?? Date.now();
  const expires = now + 86_400_000;
  const size = opts.size ?? 100;
  const body = { id, expires, downloads: false, password: false, size, team: opts.team, att: opts.att ?? null, device, at: now, sig: signText(`cerno-share:${id}:${expires}:${size}`, now, secret) };
  const res = await call(store, "/api/shares", { method: "POST", body: JSON.stringify(body) }, opts.env, now);
  return { id, res, token: res.ok ? ((await res.json()) as { token: string }).token : "" };
}

describe("review service", () => {
  it("makes a link, takes its files in parts, and serves them once it's ready", async () => {
    const store = new MemoryStore();
    const { id, token, res } = await make(store, { size: 2048 });
    expect(res.status).toBe(200);
    const auth = { authorization: `Bearer ${token}` };
    // Not public until ready.
    expect((await call(store, `/api/shares/${id}`)).status).toBe(404);
    expect((await call(store, `/api/shares/${id}/files/manifest?part=0`, { method: "PUT", body: new Uint8Array(10) })).status).toBe(403);
    expect((await call(store, `/api/shares/${id}/files/manifest?part=1`, { method: "PUT", headers: auth, body: new Uint8Array(10) })).status).toBe(400);
    for (const [part, n] of [
      [0, 600],
      [1, 400]
    ])
      expect((await call(store, `/api/shares/${id}/files/manifest?part=${part}`, { method: "PUT", headers: auth, body: new Uint8Array(n).fill(part + 1) })).status).toBe(200);
    expect((await call(store, `/api/shares/${id}/files/0123456789abcdef.review.mp4?part=0`, { method: "PUT", headers: auth, body: new Uint8Array(5000) })).status).toBe(413);
    expect((await call(store, `/api/shares/${id}/ready`, { method: "POST", headers: auth })).status).toBe(200);
    const info = (await (await call(store, `/api/shares/${id}`)).json()) as { files: { name: string; size: number }[] };
    expect(info.files).toEqual([{ name: "manifest", size: 1000 }]);
    const file = new Uint8Array(await (await call(store, `/api/shares/${id}/files/manifest`)).arrayBuffer());
    expect(file.length).toBe(1000);
    expect([file[0], file[599], file[600], file[999]]).toEqual([1, 1, 2, 2]);
    expect(PART_BYTES).toBe(32 * 1024 * 1024);
  });

  it("marks notes sent with the link's token as the team's", async () => {
    const store = new MemoryStore();
    const { id, token } = await make(store);
    const auth = { authorization: `Bearer ${token}` };
    await call(store, `/api/shares/${id}/files/manifest`, { method: "PUT", headers: auth, body: new Uint8Array(10) });
    await call(store, `/api/shares/${id}/ready`, { method: "POST", headers: auth });
    await call(store, `/api/shares/${id}/notes`, { method: "POST", body: JSON.stringify({ box: "Y2xpZW50" }) });
    await call(store, `/api/shares/${id}/notes`, { method: "POST", headers: auth, body: JSON.stringify({ box: "dGVhbQ==" }) });
    expect((await call(store, `/api/shares/${id}/notes`, { method: "POST", body: JSON.stringify({ box: "not base64!" }) })).status).toBe(400);
    const { notes } = (await (await call(store, `/api/shares/${id}/notes?after=0`)).json()) as { notes: { seq: number; team?: boolean }[] };
    expect(notes.map((n) => [n.seq, !!n.team])).toEqual([
      [1, false],
      [2, true]
    ]);
  });

  it("counts openings, and tells only the team", async () => {
    const store = new MemoryStore();
    const team = "ab".repeat(16);
    const { id, token } = await make(store, { team });
    const auth = { authorization: `Bearer ${token}` };
    const opens = (who?: string) => call(store, `/api/shares/${id}/opens`, who ? { headers: { authorization: `Bearer ${who}` } } : {});
    expect((await call(store, `/api/shares/${id}/opens`, { method: "POST" })).status).toBe(404); // not ready
    await call(store, `/api/shares/${id}/files/manifest`, { method: "PUT", headers: auth, body: new Uint8Array(10) });
    await call(store, `/api/shares/${id}/ready`, { method: "POST", headers: auth });
    expect(await (await opens(team)).json()).toEqual({ opens: { count: 0, last: 0 } });
    for (let i = 0; i < 2; i += 1) expect((await call(store, `/api/shares/${id}/opens`, { method: "POST" })).status).toBe(200);
    const got = (await (await opens(team)).json()) as { opens: { count: number; last: number } };
    expect(got.opens.count).toBe(2);
    expect(got.opens.last).toBeGreaterThan(0);
    expect((await opens(token)).status).toBe(200);
    expect((await opens()).status).toBe(403);
    expect((await opens("cd".repeat(16))).status).toBe(403);
    // Not in what anyone with the link can ask for.
    expect(await (await call(store, `/api/shares/${id}`)).json()).not.toHaveProperty("opens");
    // A link from before openings were counted says so.
    delete store.recs.get(id)!.opens;
    expect(await (await opens(team)).json()).toEqual({ opens: null });
    await call(store, `/api/shares/${id}/opens`, { method: "POST" });
    expect(await (await opens(team)).json()).toMatchObject({ opens: { count: 1, partial: true } });
  });

  it("refuses bad signatures, expired links and strangers' deletes", async () => {
    const store = new MemoryStore();
    const now = Date.now();
    const bad = await call(store, "/api/shares", { method: "POST", body: JSON.stringify({ id: "AAAAAAAAAAAAAAA2", expires: now + 1000, size: 10, device, at: now, sig: "00".repeat(64) }) });
    expect(bad.status).toBe(401);
    const { id, token } = await make(store, { now });
    expect((await call(store, `/api/shares/${id}`, { method: "DELETE" })).status).toBe(403);
    expect((await call(store, `/api/shares/${id}/notes`, {}, {}, now + 2 * 86_400_000)).status).toBe(410);
    await store.sweep(now + 2 * 86_400_000);
    expect(await store.get(id)).toBeNull();
    const again = await make(store, { now });
    expect((await call(store, `/api/shares/${again.id}`, { method: "DELETE", headers: { authorization: `Bearer ${again.token}` } })).status).toBe(200);
    expect(token).not.toBe(again.token);
  });

  it("asks for a Forme sign-in when the service has an accounts key", async () => {
    const acct = bytesToHex(randomBytes(32));
    const accountsKey = bytesToHex(ed25519.getPublicKey(Uint8Array.from(Buffer.from(acct, "hex"))));
    const env = { accountsKey };
    expect((await make(new MemoryStore(), { env })).res.status).toBe(401);
    const at = Date.now();
    const att = { v: 1, email: "evan@example.com", device, at, sig: bytesToHex(ed25519.sign(attestationBytes({ email: "evan@example.com", device, at }), Uint8Array.from(Buffer.from(acct, "hex")))) };
    expect((await make(new MemoryStore(), { env, att })).res.status).toBe(200);
  });

  it("serves any stretch of a file, across its parts", async () => {
    expect(piecesOf([600, 400, 10], 590, 1005)).toEqual([
      { part: 0, offset: 590, length: 10 },
      { part: 1, offset: 0, length: 400 },
      { part: 2, offset: 0, length: 5 }
    ]);
    expect(parseRange("bytes=0-99", 1000)).toEqual([0, 100]);
    expect(parseRange("bytes=900-5000", 1000)).toEqual([900, 1000]);
    expect(parseRange("bytes=900-", 1000)).toEqual([900, 1000]);
    for (const bad of [null, "bytes=1000-", "bytes=5-2", "bytes=-5", "bytes=0-1,4-5", "items=0-1"]) expect(parseRange(bad, 1000)).toBeNull();

    const store = new MemoryStore();
    const { id, token } = await make(store, { size: 4096 });
    const auth = { authorization: `Bearer ${token}` };
    const name = "0123456789abcdef.audio.m4a";
    await call(store, `/api/shares/${id}/files/manifest`, { method: "PUT", headers: auth, body: new Uint8Array(10) });
    for (const [part, n] of [
      [0, 600],
      [1, 400]
    ])
      await call(store, `/api/shares/${id}/files/${name}?part=${part}`, { method: "PUT", headers: auth, body: new Uint8Array(n).fill(part + 1) });
    await call(store, `/api/shares/${id}/ready`, { method: "POST", headers: auth });
    const res = await call(store, `/api/shares/${id}/files/${name}`, { headers: { range: "bytes=598-602" } });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 598-602/1000");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 1, 2, 2, 2]);
    const past = await call(store, `/api/shares/${id}/files/${name}`, { headers: { range: "bytes=1000-1001" } });
    expect([past.status, past.headers.get("content-range")]).toEqual([416, "bytes */1000"]);
  });

  it("holds a team's links to a cap, and gives the room back when one goes", async () => {
    const store = new MemoryStore();
    const team = "ab".repeat(16);
    const env = { teamCap: 1000 };
    const usage = async (secretHex = secret) => {
      const at = Date.now();
      const body = { team, device: publicKey(secretHex), at, sig: signText(`cerno-usage:${team}`, at, secretHex) };
      return (await call(store, "/api/usage", { method: "POST", body: JSON.stringify(body) }, env)).json();
    };
    const a = await make(store, { id: "AAAAAAAAAAAAAAA1", size: 600, team, env });
    expect(a.res.status).toBe(200);
    expect(await usage()).toEqual({ used: 600, cap: 1000 });
    const full = await make(store, { id: "AAAAAAAAAAAAAAA2", size: 500, team, env });
    expect(full.res.status).toBe(507);
    expect(((await full.res.json()) as { error: string }).error).toContain("Take down a link");
    // Another project has its own room. So does an app from before 0.4, which doesn't say which project it is.
    expect((await make(store, { id: "AAAAAAAAAAAAAAA3", size: 900, team: "cd".repeat(16), env })).res.status).toBe(200);
    expect((await make(store, { id: "AAAAAAAAAAAAAAA4", size: 900, env })).res.status).toBe(200);
    await call(store, `/api/shares/${a.id}`, { method: "DELETE", headers: { authorization: `Bearer ${a.token}` } }, env);
    expect(await usage()).toEqual({ used: 0, cap: 1000 });
    expect((await make(store, { id: "AAAAAAAAAAAAAAA2", size: 500, team, env })).res.status).toBe(200);
    // Usage is only for someone with a key, about a project whose name they know.
    expect((await call(store, "/api/usage", { method: "POST", body: JSON.stringify({ team, device, at: Date.now(), sig: "00".repeat(64) }) }, env)).status).toBe(401);
  });

  it("counts a link until a day after its end, even if nobody says it's gone", () => {
    const day = 86_400_000;
    const one = hold({}, "a", 700, day, 1000, 0);
    expect(one.ok).toBe(true);
    expect(hold(one.held, "b", 400, 3 * day, 1000, day)).toMatchObject({ ok: false, used: 700 });
    expect(hold(one.held, "b", 400, 3 * day, 1000, 2 * day + 1)).toMatchObject({ ok: true, used: 400 });
    // The same link again (a retry) isn't counted twice.
    expect(hold(one.held, "a", 700, day, 1000, 0)).toMatchObject({ ok: true, used: 700 });
  });
});
