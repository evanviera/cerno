import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import type { Stroke } from "../types";

// Everything people do in a review is a signed event, appended to their own
// computer's file in cerno-data/notes/ (or, for clients, sent to the share).
// The id is a hash of the event's fields and the author's device key signs
// it, so anyone holding a copy can check who wrote it. Same idea as Atrium.

export type Kind =
  | "note" // a note on a frame (or range), optionally with a drawing
  | "reply"
  | "edit" // author changes a note's or reply's text/drawing
  | "delete" // author removes a note or reply
  | "resolve"
  | "reopen"
  | "status" // a version's status: review / changes / approved
  | "list" // a review list (saved, ordered set of versions), whole
  | "unlist"
  | "share" // a client link was made (keeps the key, so the team can follow its notes)
  | "unshare"
  | "group" // which shot files belong to, set by hand (list: { id: shot key, name, items: media ids and "name:" trails })
  | "number" // a version's number, set by hand (text: "12"; "" for the file's own)
  | "profile"; // this computer's person: name, verified email

export const KINDS: readonly Kind[] = ["note", "reply", "edit", "delete", "resolve", "reopen", "status", "list", "unlist", "share", "unshare", "group", "number", "profile"];

export type Status = "review" | "changes" | "approved";
export const STATUSES: readonly Status[] = ["review", "changes", "approved"];

export interface ShareInfo {
  id: string;
  /** The link's key, hex. Lets teammates' apps read client notes too. */
  key: string;
  url: string;
  title: string;
  media: string[];
  expires: number;
  password: boolean;
  downloads: boolean;
  /** The team's notes went with it (and newer ones follow). */
  notes?: boolean;
}

export interface EventBody {
  kind: Kind;
  /** Version (media id) it's about. */
  media?: string;
  frame?: number;
  /** Last frame of a range note. */
  frameEnd?: number;
  text?: string;
  drawing?: Stroke[];
  /** The note or reply an event acts on. */
  target?: string;
  status?: Status;
  /** `was`: a review list as its author saw it, so two people's changes to it both count (lib/lists). */
  list?: { id: string; name: string; items: string[]; was?: { name: string; items: string[] } };
  share?: ShareInfo;
  /** From someone reviewing through a client link. */
  client?: boolean;
  email?: string;
}

export interface CernoEvent extends EventBody {
  v: 1;
  id: string;
  /** Author's device public key, hex. */
  by: string;
  /** Author's name when they wrote it. */
  name: string;
  at: number;
  sig: string;
}

export function canonical(e: Omit<CernoEvent, "id" | "sig">): string {
  const { v, by, name, at, kind, media, frame, frameEnd, text, drawing, target, status, list, share, client, email } = e;
  return JSON.stringify([v, by, name, at, kind, media ?? null, frame ?? null, frameEnd ?? null, text ?? null, drawing ?? null, target ?? null, status ?? null, list ?? null, share ?? null, client ?? null, email ?? null]);
}

export function eventId(e: Omit<CernoEvent, "id" | "sig">): string {
  return bytesToHex(sha256(utf8ToBytes(canonical(e)))).slice(0, 32);
}

export function newSecret(): string {
  return bytesToHex(randomBytes(32));
}

export function publicKey(secretHex: string): string {
  return bytesToHex(ed25519.getPublicKey(hexToBytes(secretHex)));
}

export function signEvent(body: EventBody, secretHex: string, name: string, at = Date.now()): CernoEvent {
  const clean = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) as EventBody;
  const base = { v: 1 as const, by: publicKey(secretHex), name: name.slice(0, 60), at, ...clean };
  const id = eventId(base);
  return { ...base, id, sig: bytesToHex(ed25519.sign(hexToBytes(id), hexToBytes(secretHex))) };
}

const MAX_TEXT = 8000;

/** Shape and signature check. Anything that fails is ignored, wherever it came from. */
export function verifyEvent(e: unknown): e is CernoEvent {
  if (!e || typeof e !== "object") return false;
  const v = e as CernoEvent;
  if (v.v !== 1 || !KINDS.includes(v.kind) || typeof v.by !== "string" || !/^[0-9a-f]{64}$/.test(v.by)) return false;
  if (typeof v.at !== "number" || typeof v.name !== "string" || typeof v.id !== "string" || typeof v.sig !== "string") return false;
  if (v.text !== undefined && (typeof v.text !== "string" || v.text.length > MAX_TEXT)) return false;
  if (v.frame !== undefined && (!Number.isInteger(v.frame) || v.frame < 0)) return false;
  if (v.drawing !== undefined && (!Array.isArray(v.drawing) || v.drawing.length > 500)) return false;
  try {
    const { id, sig, ...rest } = v;
    if (eventId(rest) !== id) return false;
    return ed25519.verify(hexToBytes(sig), hexToBytes(id), hexToBytes(v.by));
  } catch {
    return false;
  }
}

/** Parse a .jsonl file: verified events only. */
export function parseLines(text: string): CernoEvent[] {
  const out: CernoEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (verifyEvent(e)) out.push(e);
    } catch {
      // a half-synced last line; the rest still counts
    }
  }
  return out;
}
