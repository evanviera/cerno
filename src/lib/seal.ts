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
