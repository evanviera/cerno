import type { Backend } from "../ipc";
import type { PickedFile } from "../types";
import type { Account } from "./account";
import { hexToBytes, bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { contentKey, CHUNK, newKey, sealChunks, sealedSize, sealFile, shareId } from "./seal.js";
import { deleteShare, Hiccup, MANIFEST, markReady } from "./share.js";
import { createDelivery, dataName, deliveryUrl, partRange, partsOf, PART_CHUNKS, putDeliveryPart, sentSoFar, type DeliveryManifest } from "./delivery.js";
import { Eta } from "./reviewable.js";

// Sending deliveries from this computer: one after another, a few parts at a
// time, carrying on after a lost connection or a restart. What this computer
// sent is kept on it (localStorage), like a client link's upload token.

const KEEP = "cerno:deliveries";
/** Parts on their way at once. */
const AT_ONCE = 3;

export interface Delivery {
  id: string;
  service: string;
  url: string;
  token: string;
  /** What its files are sealed with, hex (the link's key and its password). */
  content: string;
  title: string;
  from: string;
  note: string;
  createdAt: number;
  expires: number;
  password: boolean;
  plain: boolean;
  size: number;
  /** `pick`: what the file is read by. `folder`: how many files are in it. `base`: this file's sealing starts from here every time, so parts sent again are the same bytes. */
  files: { pick: string; path: string; name: string; size: number; base: string; folder?: number }[];
  state: "sending" | "ready" | "failed";
  error?: string;
  got?: { count: number; last: number };
}

export interface SendOptions {
  title: string;
  from: string;
  note: string;
  files: PickedFile[];
  days: number;
  password: string;
  plain: boolean;
}

export interface Sending {
  id: string;
  sent: number;
  size: number;
  /** Seconds left, once it's known. */
  left?: number;
  /** No connection for now: it carries on when there is one. */
  waiting: boolean;
}

export interface SenderState {
  list: Delivery[];
  now: Sending | null;
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

function load(): Delivery[] {
  try {
    const all = JSON.parse(localStorage.getItem(KEEP) ?? "[]") as Delivery[];
    return all.filter((d) => d.expires > Date.now());
  } catch {
    return [];
  }
}

const sealedParts = (d: Delivery, f: { size: number }, i: number) => {
  const [from, to] = partRange(f.size, i);
  if (d.plain) return to - from;
  return i === 0 ? sealedSize(to) : to - from + Math.ceil((to - from) / CHUNK) * 16;
};

export class Sender {
  state: SenderState;
  private heard = new Set<() => void>();
  private stops = new Map<string, AbortController>();
  private running = false;

  constructor(
    private backend: Pick<Backend, "readPicked" | "forgetPicked" | "deviceSecret">,
    private pause = (n: number) => Math.min(30_000, 1000 * 2 ** n)
  ) {
    this.state = { list: load(), now: null };
  }

  subscribe = (f: () => void) => {
    this.heard.add(f);
    return () => void this.heard.delete(f);
  };
  snapshot = () => this.state;

  private set(s: Partial<SenderState>) {
    this.state = { ...this.state, ...s };
    if (s.list) localStorage.setItem(KEEP, JSON.stringify(s.list));
    this.heard.forEach((f) => f());
  }
  private change(id: string, d: Partial<Delivery>) {
    this.set({ list: this.state.list.map((x) => (x.id === id ? { ...x, ...d } : x)) });
  }

  /** Make the link and start sending. Fails if the link can't be made. */
  async send(service: string, o: SendOptions, account: Account | null): Promise<Delivery> {
    const key = newKey();
    const content = contentKey(key, o.password);
    const d: Delivery = {
      id: shareId(key),
      service,
      url: deliveryUrl(service, shareId(key), key),
      token: "",
      content: bytesToHex(content),
      title: o.title,
      from: o.from,
      note: o.note,
      createdAt: Date.now(),
      expires: Date.now() + o.days * 86_400_000,
      password: !!o.password,
      plain: o.plain,
      size: 0,
      files: o.files.map((f) => ({ pick: f.id, path: f.path, name: f.name, size: f.size, base: bytesToHex(randomBytes(8)), folder: f.files })),
      state: "sending"
    };
    d.size = d.files.reduce((t, f) => t + (d.plain ? f.size : sealedSize(f.size)), 0) + (await this.manifest(d)).length;
    const { token } = await createDelivery(service, { id: d.id, expires: d.expires, password: d.password, size: d.size, plain: d.plain ? d.files.map((f) => f.name) : undefined }, account, await this.backend.deviceSecret());
    d.token = token;
    this.set({ list: [d, ...this.state.list] });
    void this.run();
    return d;
  }

  private manifest(d: Delivery): Promise<Uint8Array> {
    const m: DeliveryManifest = { format: 1, title: d.title, from: d.from, note: d.note, createdAt: d.createdAt, plain: d.plain, files: d.files.map(({ name, size, folder }) => ({ name, size, folder })) };
    return sealFile(new TextEncoder().encode(JSON.stringify(m)), hexToBytes(d.content), MANIFEST);
  }

  /** Send what's waiting to be sent, oldest first. Safe to call any time. */
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const d = [...this.state.list].reverse().find((x) => x.state === "sending");
        if (!d) break;
        const stop = new AbortController();
        this.stops.set(d.id, stop);
        try {
          await this.upload(d, stop);
          this.change(d.id, { state: "ready" });
        } catch (e) {
          if (!stop.signal.aborted || !isAbort(e)) this.change(d.id, { state: "failed", error: e instanceof Error ? e.message : String(e) });
        } finally {
          this.stops.delete(d.id);
          void this.letGo(d);
        }
      }
    } finally {
      this.running = false;
      this.set({ now: null });
    }
  }

  /** Files no other delivery still needs can't be read any more. */
  private letGo(d: Delivery) {
    const needed = new Set(this.state.list.filter((x) => x.state === "sending" && x.id !== d.id).flatMap((x) => x.files.map((f) => f.pick)));
    return this.backend.forgetPicked(d.files.map((f) => f.pick).filter((p) => !needed.has(p))).catch(() => {});
  }

  /** Try until there's a connection. Anything else that goes wrong is final. */
  private async through<T>(f: () => Promise<T>, signal: AbortSignal): Promise<T> {
    for (let n = 0; ; n += 1) {
      signal.throwIfAborted();
      try {
        const out = await f();
        if (n) this.moving(false);
        return out;
      } catch (e) {
        if (signal.aborted) signal.throwIfAborted();
        if (!(e instanceof Hiccup)) throw e;
        this.moving(true);
        await new Promise<void>((r) => {
          const t = setTimeout(r, this.pause(n));
          signal.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
        });
      }
    }
  }
  private moving(waiting: boolean) {
    if (this.state.now && this.state.now.waiting !== waiting) this.set({ now: { ...this.state.now, waiting } });
  }

  private async upload(d: Delivery, stop: AbortController): Promise<void> {
    const { signal } = stop;
    this.set({ now: { id: d.id, sent: 0, size: d.size, waiting: false } });
    const there = await this.through(() => sentSoFar(d.service, d.id, d.token, signal), signal).catch((e: unknown) => {
      throw e instanceof Error && /doesn't exist/.test(e.message) ? new Error("This upload stopped for more than a day, so it was cleared away. Send it again.") : e;
    });
    if (there.ready) return;
    const key = hexToBytes(d.content);
    const eta = new Eta();
    let sent = 0;
    const todo: { n: number; i: number; bytes: number }[] = [];
    d.files.forEach((f, n) => {
      for (let i = 0; i < partsOf(f.size); i += 1) {
        const bytes = sealedParts(d, f, i);
        if (there.parts[dataName(n)]?.[i] === bytes) sent += bytes;
        else todo.push({ n, i, bytes });
      }
    });
    const step = (bytes: number) => {
      sent += bytes;
      this.set({ now: { id: d.id, sent, size: d.size, waiting: false, left: eta.update(d.id, sent / d.size, Date.now()) } });
    };
    step(0);
    const line = async () => {
      for (let p = todo.shift(); p; p = todo.shift()) {
        const { n, i, bytes } = p;
        const f = d.files[n];
        const [from, to] = partRange(f.size, i);
        const plain = await this.backend.readPicked(f.pick, from, to - from);
        signal.throwIfAborted();
        if (plain.length !== to - from) throw new Error(`${f.name} changed while it was being sent.`);
        const body = d.plain ? plain : await sealChunks(plain, i * PART_CHUNKS, f.size, key, dataName(n), hexToBytes(f.base));
        await this.through(() => putDeliveryPart(d.service, d.id, d.token, dataName(n), i, body, signal), signal);
        step(bytes);
      }
    };
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, line));
    } catch (e) {
      stop.abort(); // the other lines too
      if (!isAbort(e)) void deleteShare(d.service, d.id, d.token).catch(() => {});
      throw e;
    }
    const manifest = await this.manifest(d);
    await this.through(() => putDeliveryPart(d.service, d.id, d.token, MANIFEST, 0, manifest, signal), signal);
    await this.through(() => markReady(d.service, d.id, d.token), signal);
  }

  /** Take a delivery down (or stop sending it). The link stops working at once. */
  async remove(id: string): Promise<void> {
    const d = this.state.list.find((x) => x.id === id);
    if (!d) return;
    // Off the list first, or the line would pick it up again.
    const off = () => this.set({ list: this.state.list.filter((x) => x.id !== id) });
    if (d.state === "sending") off();
    this.stops.get(id)?.abort();
    if (d.state !== "failed") {
      try {
        await deleteShare(d.service, id, d.token);
      } catch (e) {
        // Gone already is fine. Offline isn't: the link would still work.
        if (e instanceof Hiccup && d.state === "ready") throw e;
      }
    }
    off();
    if (d.state === "sending") void this.letGo(d);
  }

  /** Ask how often each was downloaded. */
  async refresh(): Promise<void> {
    await Promise.all(
      this.state.list
        .filter((d) => d.state === "ready" && !d.plain)
        .map(async (d) => {
          const s = await sentSoFar(d.service, d.id, d.token).catch(() => null);
          if (s?.got && s.got.count !== d.got?.count) this.change(d.id, { got: s.got });
        })
    );
  }
}
