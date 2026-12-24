import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";

// Sealing for everything that leaves the team's folder. The review service
// (live rooms and client links) only ever holds sealed bytes: a live room is
// a hash of the project's (or link's) key, and a link's key rides in the
// URL's #fragment, which browsers never send to a server.

export function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64url(bytes: Uint8Array): string {
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64url(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return unb64(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
}

export function newKey(): string {
  return bytesToHex(randomBytes(32));
}

/** The live room for a key: the service sees this, never the key. */
export function liveRoom(keyHex: string): string {
  return bytesToHex(sha256(utf8ToBytes(`cerno-live:${keyHex}`))).slice(0, 32);
}

/** A share's public id, from its key. */
export function shareId(keyHex: string): string {
  return b64url(sha256(utf8ToBytes(`cerno-share:${keyHex}`))).slice(0, 16);
}

/** With a password, the key that seals a link's files mixes it in, so the
 *  service never needs to know or check it: a wrong password can't open them. */
export function contentKey(keyHex: string, password = ""): Uint8Array {
  return hkdf(sha256, hexToBytes(keyHex), utf8ToBytes(password), utf8ToBytes("cerno-content-v1"), 32);
}

/** Seal a small message (live sessions, client notes). */
export function sealText(text: string, key: Uint8Array): string {
  const nonce = randomBytes(24);
  const ct = xchacha20poly1305(key, nonce).encrypt(utf8ToBytes(text));
  const out = new Uint8Array(24 + ct.length);
  out.set(nonce);
  out.set(ct, 24);
  return b64(out);
}

export function openText(box: string, key: Uint8Array): string | null {
  try {
    const raw = unb64(box);
    return new TextDecoder().decode(xchacha20poly1305(key, raw.subarray(0, 24)).decrypt(raw.subarray(24)));
  } catch {
    return null;
  }
}

export function liveKeyBytes(keyHex: string): Uint8Array {
  return hkdf(sha256, hexToBytes(keyHex), new Uint8Array(), utf8ToBytes("cerno-live-v1"), 32);
}

// Files for client links are sealed with AES-256-GCM (WebCrypto, so it runs at
// hardware speed in the app and in browsers) in 1 MiB chunks. Layout: "CRN1",
// 8-byte random nonce base, u32 chunk size, u64 plain length, then each
// chunk's ciphertext (+16-byte tag). A chunk's 12-byte nonce is the base and
// its index; its additional data names the file and the index and says
// whether it's the last, so chunks can't be swapped, dropped or moved
// between files.

export const CHUNK = 1024 * 1024;
const MAGIC = [0x43, 0x52, 0x4e, 0x31];
const HEADER = 4 + 8 + 4 + 8;
const TAG = 16;
/** A full chunk once sealed. */
export const SEALED_CHUNK = CHUNK + TAG;

function nonceFor(base: Uint8Array, index: number): Uint8Array<ArrayBuffer> {
  const n = new Uint8Array(12);
  n.set(base);
  new DataView(n.buffer).setUint32(8, index);
  return n;
}

const aad = (name: string, index: number, last: boolean) => utf8ToBytes(`${name}:${index}:${last ? 1 : 0}`) as Uint8Array<ArrayBuffer>;

function aesKey(key: Uint8Array, use: "encrypt" | "decrypt"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", key as Uint8Array<ArrayBuffer>, "AES-GCM", false, [use]);
}

export async function sealFile(plain: Uint8Array, key: Uint8Array, name: string): Promise<Uint8Array> {
  const k = await aesKey(key, "encrypt");
  const base = randomBytes(8);
  const chunks = Math.max(1, Math.ceil(plain.length / CHUNK));
  const out = new Uint8Array(HEADER + plain.length + chunks * TAG);
  out.set(MAGIC);
  out.set(base, 4);
  const dv = new DataView(out.buffer);
  dv.setUint32(12, CHUNK);
  dv.setBigUint64(16, BigInt(plain.length));
  let at = HEADER;
  for (let i = 0; i < chunks; i += 1) {
    const part = plain.subarray(i * CHUNK, Math.min(plain.length, (i + 1) * CHUNK)) as Uint8Array<ArrayBuffer>;
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonceFor(base, i), additionalData: aad(name, i, i === chunks - 1) }, k, part));
    out.set(ct, at);
    at += ct.length;
  }
  return out;
}

/** Open a sealed file, as a whole. Throws if anything was changed or the key is wrong. */
export async function openFile(sealed: Uint8Array, key: Uint8Array, name: string): Promise<Uint8Array> {
  if (sealed.length < HEADER || MAGIC.some((b, i) => sealed[i] !== b)) throw new Error("Not a sealed file");
  const dv = new DataView(sealed.buffer, sealed.byteOffset, sealed.byteLength);
  const size = dv.getUint32(12);
  const total = Number(dv.getBigUint64(16));
  const chunks = Math.max(1, Math.ceil(total / size));
  if (size < 1 || sealed.length !== HEADER + total + chunks * TAG) throw new Error("This file is incomplete.");
  const base = sealed.slice(4, 12);
  const k = await aesKey(key, "decrypt");
  const out = new Uint8Array(total);
  let at = HEADER;
  for (let i = 0; i < chunks; i += 1) {
    const len = Math.min(size, total - i * size) + TAG;
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonceFor(base, i), additionalData: aad(name, i, i === chunks - 1) }, k, sealed.subarray(at, at + len) as Uint8Array<ArrayBuffer>);
    out.set(new Uint8Array(pt), i * size);
    at += len;
  }
  return out;
}

/** How a sealed file is laid out, from its first bytes. */
export interface SealedLayout {
  /** Plain bytes in each chunk (the last has fewer). */
  chunk: number;
  chunks: number;
  /** The plain file's length, and the sealed file's. */
  total: number;
  sealed: number;
  base: Uint8Array;
}

export const SEAL_HEADER = HEADER;

export function sealedLayout(head: Uint8Array): SealedLayout {
  if (head.length < HEADER || MAGIC.some((b, i) => head[i] !== b)) throw new Error("Not a sealed file");
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const chunk = dv.getUint32(12);
  const total = Number(dv.getBigUint64(16));
  if (chunk < 1) throw new Error("This file is incomplete.");
  const chunks = Math.max(1, Math.ceil(total / chunk));
  return { chunk, chunks, total, sealed: HEADER + total + chunks * TAG, base: head.slice(4, 12) };
}

/** Where chunk `i` starts in the sealed file (chunk `chunks` is the file's end). */
export function chunkAt(l: SealedLayout, i: number): number {
  return i >= l.chunks ? l.sealed : HEADER + i * (l.chunk + TAG);
}

/** Opens single chunks of a sealed file. Each is checked against the file's name and its own place, like the whole file is. */
export async function chunkOpener(key: Uint8Array, name: string, l: SealedLayout): Promise<(i: number, sealed: Uint8Array) => Promise<Uint8Array>> {
  const k = await aesKey(key, "decrypt");
  return async (i, sealed) =>
    new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonceFor(l.base, i), additionalData: aad(name, i, i === l.chunks - 1) }, k, sealed as Uint8Array<ArrayBuffer>));
}

/** Bytes that arrive in pieces, taken out in exact lengths. */
export class Pending {
  private parts: Uint8Array[] = [];
  length = 0;

  push(bytes: Uint8Array) {
    if (!bytes.length) return;
    this.parts.push(bytes);
    this.length += bytes.length;
  }

  take(n: number): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(n);
    let at = 0;
    while (at < n) {
      const p = this.parts[0];
      const k = Math.min(p.length, n - at);
      out.set(p.subarray(0, k), at);
      at += k;
      if (k === p.length) this.parts.shift();
      else this.parts[0] = p.subarray(k);
    }
    this.length -= n;
    return out;
  }
}

/** The sealed size of a file of `plain` bytes. */
export function sealedSize(plain: number): number {
  return HEADER + plain + Math.max(1, Math.ceil(plain / CHUNK)) * TAG;
}

/**
 * Seal a file read a block at a time, handing back the sealed bytes in pieces
 * of `piece` bytes (the last may be shorter). The same layout as sealFile, so
 * a review copy of any length is never held whole.
 */
export async function* sealStream(read: (offset: number, length: number) => Promise<Uint8Array>, total: number, key: Uint8Array, name: string, piece: number): AsyncGenerator<Uint8Array> {
  const k = await aesKey(key, "encrypt");
  const base = randomBytes(8);
  const chunks = Math.max(1, Math.ceil(total / CHUNK));
  const head = new Uint8Array(HEADER);
  head.set(MAGIC);
  head.set(base, 4);
  const dv = new DataView(head.buffer);
  dv.setUint32(12, CHUNK);
  dv.setBigUint64(16, BigInt(total));
  const out = new Pending();
  out.push(head);
  const BLOCK = 32;
  for (let first = 0; first < chunks; first += BLOCK) {
    const from = first * CHUNK;
    const block = total ? await read(from, Math.min(total, (first + BLOCK) * CHUNK) - from) : new Uint8Array(0);
    for (let i = first; i < Math.min(chunks, first + BLOCK); i += 1) {
      const part = block.subarray((i - first) * CHUNK, Math.min(block.length, (i - first + 1) * CHUNK)) as Uint8Array<ArrayBuffer>;
      out.push(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonceFor(base, i), additionalData: aad(name, i, i === chunks - 1) }, k, part)));
      while (out.length >= piece) yield out.take(piece);
    }
  }
  if (out.length) yield out.take(out.length);
}

/**
 * Any stretch of whole chunks of a sealed file, made on its own: chunks
 * [first, first + plain / CHUNK), after the header if they're the first. The
 * same `base` always seals the same bytes the same way, so an upload can carry
 * on where it stopped. Never use one `base` and key for bytes that changed.
 */
export async function sealChunks(plain: Uint8Array, first: number, total: number, key: Uint8Array, name: string, base: Uint8Array): Promise<Uint8Array> {
  const k = await aesKey(key, "encrypt");
  const chunks = Math.max(1, Math.ceil(total / CHUNK));
  const count = Math.max(1, Math.ceil(plain.length / CHUNK));
  const head = first === 0 ? HEADER : 0;
  const out = new Uint8Array(head + plain.length + count * TAG);
  if (head) {
    out.set(MAGIC);
    out.set(base, 4);
    const dv = new DataView(out.buffer);
    dv.setUint32(12, CHUNK);
    dv.setBigUint64(16, BigInt(total));
  }
  await Promise.all(
    Array.from({ length: count }, async (_, n) => {
      const i = first + n;
      const part = plain.subarray(n * CHUNK, (n + 1) * CHUNK) as Uint8Array<ArrayBuffer>;
      const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonceFor(base, i), additionalData: aad(name, i, i === chunks - 1) }, k, part);
      out.set(new Uint8Array(ct), head + n * (CHUNK + TAG));
    })
  );
  return out;
}

/**
 * Open a sealed file as it downloads: chunks are checked and opened as they
 * arrive, so only the plain copy is held. `next` gives the next downloaded
 * bytes, or null at the end. Throws if anything was changed or is missing.
 */
export async function openStream(next: () => Promise<Uint8Array | null>, key: Uint8Array, name: string): Promise<Uint8Array> {
  const k = await aesKey(key, "decrypt");
  const pending = new Pending();
  const fill = async (n: number) => {
    while (pending.length < n) {
      const v = await next();
      if (!v) throw new Error("This file is incomplete.");
      pending.push(v);
    }
  };
  await fill(HEADER);
  const head = pending.take(HEADER);
  if (MAGIC.some((b, i) => head[i] !== b)) throw new Error("Not a sealed file");
  const dv = new DataView(head.buffer);
  const size = dv.getUint32(12);
  const total = Number(dv.getBigUint64(16));
  if (size < 1) throw new Error("This file is incomplete.");
  const chunks = Math.max(1, Math.ceil(total / size));
  const base = head.slice(4, 12);
  const out = new Uint8Array(total);
  for (let i = 0; i < chunks; i += 1) {
    const len = Math.min(size, total - i * size) + TAG;
    await fill(len);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonceFor(base, i), additionalData: aad(name, i, i === chunks - 1) }, k, pending.take(len));
    out.set(new Uint8Array(pt), i * size);
  }
  if (pending.length || (await next())) throw new Error("This file is incomplete.");
  return out;
}
