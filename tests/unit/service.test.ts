import { describe, expect, it } from "vitest";
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { handleApi, MemoryStore, PART_BYTES } from "../../service/core.js";
import { attestationBytes, signText } from "../../src/lib/account.js";
import { publicKey } from "../../src/lib/events.js";

const base = "http://svc";
const secret = bytesToHex(randomBytes(32));
const device = publicKey(secret);

function call(store: MemoryStore, path: string, init: RequestInit = {}, env = {}, now = Date.now()) {
  return handleApi(new Request(`${base}${path}`, init), store, env, now);
}

async function make(store: MemoryStore, opts: { size?: number; att?: unknown; env?: object; now?: number } = {}) {
  const id = "AAAAAAAAAAAAAAA1";
  const now = opts.now ?? Date.now();
  const expires = now + 86_400_000;
  const size = opts.size ?? 100;
  const body = { id, expires, downloads: false, password: false, size, att: opts.att ?? null, device, at: now, sig: signText(`cerno-share:${id}:${expires}:${size}`, now, secret) };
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
    for (const [part, n] of [[0, 600], [1, 400]]) expect((await call(store, `/api/shares/${id}/files/manifest?part=${part}`, { method: "PUT", headers: auth, body: new Uint8Array(n).fill(part + 1) })).status).toBe(200);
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
    expect(notes.map((n) => [n.seq, !!n.team])).toEqual([[1, false], [2, true]]);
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
});
