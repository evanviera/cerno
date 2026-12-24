import type { Account } from "./account";
import type { PickedFile } from "../types";
import { signText } from "./account.js";
import { publicKey } from "./events.js";
import { CHUNK, openFile, contentKey } from "./seal.js";
import { call, fetchSealed, MANIFEST } from "./share.js";

// Deliveries: files handed to a client to download, with nothing to review.
// They use the review service's links (share.ts), sealed the same way, unless
// the sender asked for a plain link. docs/format.md has the format.

export interface DeliveryManifest {
  format: 1;
  title: string;
  from: string;
  note: string;
  createdAt: number;
  /** Not sealed: the page downloads these straight from the plain link. */
  plain: boolean;
  /** `folder`: this is a folder as a zip ("<folder>.zip"), with this many files in it. */
  files: { name: string; size: number; folder?: number }[];
}

/** File n's name on the service. */
export const dataName = (n: number) => `data.${n}`;

/** Each part holds this many whole chunks (sealed, they come to just under the service's 32 MB). */
export const PART_CHUNKS = 31;
const PART = PART_CHUNKS * CHUNK;

export const partsOf = (size: number) => Math.max(1, Math.ceil(size / PART));
/** The plain bytes part `i` holds: [from, to). */
export const partRange = (size: number, i: number): [number, number] => [i * PART, Math.min(size, (i + 1) * PART)];

const at = (service: string) => service.replace(/\/$/, "");

export const deliveryUrl = (service: string, id: string, key: string) => `${at(service)}/d/${id}#${key}`;
export const plainUrl = (service: string, id: string, n: number, name: string) => `${at(service)}/get/${id}/${n}/${encodeURIComponent(name)}`;

export async function createDelivery(service: string, body: { id: string; expires: number; password: boolean; size: number; plain?: string[] }, account: Account | null, secret: string): Promise<{ token: string }> {
  const now = Date.now();
  const sig = signText(`cerno-share:${body.id}:${body.expires}:${body.size}`, now, secret);
  return call(service, "/api/shares", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, kind: "delivery", downloads: true, att: account?.att ?? null, device: publicKey(secret), at: now, sig })
  });
}

export interface Sent {
  ready: boolean;
  /** File -> the size of each part that's there (0: not yet). */
  parts: Record<string, number[]>;
  /** Times a client's browser had every file, and the last time. */
  got: { count: number; last: number } | null;
}

/** What the service has of a delivery, for its sender. */
export async function sentSoFar(service: string, id: string, token: string, signal?: AbortSignal): Promise<Sent> {
  const r = await call<Partial<Sent>>(service, `/api/shares/${id}`, { headers: { authorization: `Bearer ${token}` }, signal });
  return { ready: !!r.ready, parts: r.parts ?? {}, got: r.got ?? null };
}

export async function putDeliveryPart(service: string, id: string, token: string, name: string, part: number, body: Uint8Array, signal?: AbortSignal): Promise<void> {
  await call(service, `/api/shares/${id}/files/${name}?part=${part}`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" }, body: body as BodyInit, signal });
}

export async function readDelivery(service: string, id: string, linkKey: string, password = ""): Promise<{ manifest: DeliveryManifest; key: Uint8Array }> {
  const sealed = await fetchSealed(service, id, MANIFEST);
  const key = contentKey(linkKey, password);
  try {
    return { manifest: JSON.parse(new TextDecoder().decode(await openFile(sealed, key, MANIFEST))) as DeliveryManifest, key };
  } catch {
    throw new Error(password ? "That password isn't right." : "This link can't be opened. It may be incomplete.");
  }
}

/** Tell the sender every file arrived. Nothing about who. */
export async function sayGot(service: string, id: string): Promise<void> {
  await call(service, `/api/shares/${id}/got`, { method: "POST" });
}

/** A folder goes by its own name, not its zip's. */
export const shownName = (name: string, folder?: number) => (folder === undefined ? name : name.replace(/\.zip$/, ""));

/** Why these files can't be sent, or null. */
export function cantSend(files: PickedFile[], most: number): string | null {
  const empty = files.find((f) => !f.size);
  if (empty) return `${shownName(empty.name, empty.files)} is empty.`;
  if (files.length > 200) return "One link can hold up to 200 files. Put them in a folder and send that.";
  const size = files.reduce((t, f) => t + f.size, 0);
  // A little room for sealing.
  if (size * 1.001 > most) return `One link can hold up to ${Math.floor(most / 1024 ** 3)} GB.`;
  return null;
}
