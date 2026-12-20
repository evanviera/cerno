import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { publicKey } from "./events.js";

// Sign-in for making client links. It uses the Forme account service that
// Atrium's email-code sign-in already runs (same email, a one-time code), so
// the review service knows a link was made by a real person on the team.
// Only making links needs it; reviewing and live sessions don't.

export const ACCOUNTS_URL = "https://atrium-relay.forme.md";

export interface Attestation {
  v: 1;
  email: string;
  device: string;
  at: number;
  sig: string;
}

export interface Account {
  email: string;
  att: Attestation;
  relayKey: string;
}

export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

export function attestationBytes(a: Pick<Attestation, "email" | "device" | "at">): Uint8Array {
  return sha256(utf8ToBytes(`atrium-acct:${a.email}:${a.device}:${a.at}`));
}

export function verifyAttestation(a: unknown, relayKey: string | null | undefined, device?: string): a is Attestation {
  if (!relayKey || !a || typeof a !== "object") return false;
  const v = a as Attestation;
  if (v.v !== 1 || typeof v.email !== "string" || typeof v.device !== "string" || typeof v.at !== "number" || typeof v.sig !== "string") return false;
  if (device && v.device !== device) return false;
  try {
    return ed25519.verify(hexToBytes(v.sig), attestationBytes(v), hexToBytes(relayKey));
  } catch {
    return false;
  }
}

/** Ed25519 over sha256(`${text}:${at}`), the account service's request format. */
export function signText(text: string, at: number, secret: string): string {
  return bytesToHex(ed25519.sign(sha256(utf8ToBytes(`${text}:${at}`)), hexToBytes(secret)));
}

export function verifyText(text: string, at: number, sig: string, device: string): boolean {
  try {
    return ed25519.verify(hexToBytes(sig), sha256(utf8ToBytes(`${text}:${at}`)), hexToBytes(device));
  } catch {
    return false;
  }
}

async function post<T>(base: string, path: string, body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${base.replace(/\/$/, "")}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Couldn't reach the sign-in server. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Something went wrong (${res.status}).`);
  return data;
}

export function startSignIn(email: string, base = ACCOUNTS_URL) {
  return post<{ ok: true }>(base, "/auth/start", { email });
}

export async function finishSignIn(email: string, code: string, secret: string, base = ACCOUNTS_URL): Promise<Account> {
  const e = normalizeEmail(email)!;
  const c = code.trim();
  const at = Date.now();
  const device = publicKey(secret);
  const res = await post<{ att: Attestation }>(base, "/auth/verify", { email: e, code: c, device, at, sig: signText(`atrium-signin:${e}:${c}`, at, secret) });
  const key = await fetch(`${base.replace(/\/$/, "")}/auth/key`)
    .then((r) => r.json() as Promise<{ key?: string }>)
    .then((d) => d.key ?? null)
    .catch(() => null);
  if (!verifyAttestation(res.att, key, device)) throw new Error("The server's answer didn't check out. Try again.");
  return { email: e, att: res.att, relayKey: key! };
}
