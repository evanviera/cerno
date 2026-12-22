import type { Stroke } from "../types";
import { liveKeyBytes, liveRoom, openText, sealText } from "./seal.js";

// Live sessions. Everyone plays their own copy; one person drives and the
// others follow from tiny messages ("at driver time T, frame 112, playing").
// The review service only forwards sealed messages between the people in a
// room (a hash of the project's or link's key) and keeps nothing.

export type LiveMsg =
  | { t: "here"; peer: string; name: string; color: string; app: "desktop" | "web"; session: string | null; driving: boolean; media?: string | null; items?: string[]; ready?: Ready }
  | { t: "bye"; peer: string }
  | { t: "state"; peer: string; session: string; shot?: string; media: string; frame: number; playing: boolean; rate: number; at: number }
  | { t: "ping"; peer: string; to: string; id: number; t0: number }
  | { t: "pong"; peer: string; to: string; id: number; t0: number; t1: number }
  | { t: "pointer"; peer: string; media: string; x: number | null; y: number | null }
  | { t: "stroke"; peer: string; media: string; stroke: Stroke | null }
  /** The drawing in progress: strokes finished but not saved yet, from number `from` on (a long one goes in several messages). */
  | { t: "sheet"; peer: string; media: string; from: number; strokes: Stroke[] }
  | { t: "ask"; peer: string }
  | { t: "give"; peer: string; to: string; session: string }
  | { t: "end"; peer: string; session: string };

/** How much of the session someone can play now: items whose copies they have, of all of them, and how far along the rest are (0 to 1). */
export interface Ready {
  have: number;
  of: number;
  pct: number;
}

/** At most this many items are named in a session, so the message stays small. */
export const MAX_ITEMS = 300;

/** What a session is about: the leader's review list, or what they have open. */
export function sessionItems(list: string[] | null | undefined, media: string | null): string[] {
  const all = list?.length ? list : media ? [media] : [];
  return [...new Set(all)].filter(Boolean).slice(0, MAX_ITEMS);
}

/** "3 of 4 ready": the people in the session whose copies are all here. Someone on an older Cerno doesn't say, and isn't counted. */
export function readyCount(people: { name: string; ready?: Ready }[]): { ready: number; of: number; waiting: string[] } {
  const known = people.filter((p) => p.ready);
  const waiting = known.filter((p) => p.ready!.have < p.ready!.of).map((p) => p.name);
  return { ready: known.length - waiting.length, of: known.length, waiting };
}

/** Strokes in messages small enough for the service to pass on (a stroke too big to send alone is left out). */
export function sheetParts(strokes: Stroke[], limit = 16_000): { from: number; strokes: Stroke[] }[] {
  const out: { from: number; strokes: Stroke[] }[] = [{ from: 0, strokes: [] }];
  let size = 0;
  let at = 0;
  for (const s of strokes) {
    const n = JSON.stringify(s).length;
    if (n > limit) continue;
    if (size + n > limit) {
      out.push({ from: at, strokes: [] });
      size = 0;
    }
    out[out.length - 1].strokes.push(s);
    size += n;
    at += 1;
  }
  return out;
}

export interface Peer {
  peer: string;
  name: string;
  color: string;
  app: "desktop" | "web";
  session: string | null;
  driving: boolean;
  media?: string | null;
  /** From the leader: what the session is about (media ids). */
  items?: string[];
  ready?: Ready;
  seen: number;
}

// ---- clock sync (pure) ----

export interface ClockSample {
  /** Our clock when we sent the ping. */
  t0: number;
  /** The driver's clock when it answered. */
  t1: number;
  /** Our clock when the answer came back. */
  t2: number;
}

/** Driver clock minus ours, from the sample with the shortest round trip (NTP-style). */
export function estimateOffset(samples: ClockSample[]): { offset: number; rtt: number } | null {
  if (!samples.length) return null;
  const best = samples.reduce((a, b) => (b.t2 - b.t0 < a.t2 - a.t0 ? b : a));
  return { offset: best.t1 - (best.t0 + best.t2) / 2, rtt: best.t2 - best.t0 };
}

/** Where the driver is now, in (fractional) frames. */
export function driverFrame(s: { frame: number; playing: boolean; rate: number; at: number }, fps: number, localNow: number, offset: number): number {
  if (!s.playing) return s.frame;
  return s.frame + ((localNow + offset - s.at) / 1000) * fps * s.rate;
}

export type FollowAction = { kind: "none"; rate: number } | { kind: "nudge"; rate: number } | { kind: "seek"; frame: number; play: boolean };

/** How a follower catches up: under a frame off, nothing; a few frames, a tiny
 *  speed change nobody notices (at most 3%); more, a jump. */
export function followAction(local: { frame: number; playing: boolean }, target: number, driver: { playing: boolean; rate: number }, count: number): FollowAction {
  const t = Math.max(0, Math.min(count - 1, target));
  if (!driver.playing) return local.playing || Math.round(local.frame) !== Math.round(t) ? { kind: "seek", frame: Math.round(t), play: false } : { kind: "none", rate: driver.rate };
  if (!local.playing) return { kind: "seek", frame: Math.round(t), play: true };
  const diff = t - local.frame;
  if (Math.abs(diff) < 1) return { kind: "none", rate: driver.rate };
  if (Math.abs(diff) <= 3 && Math.sign(driver.rate) * diff > -3) {
    const nudge = Math.max(-0.03, Math.min(0.03, diff * 0.01 * Math.sign(driver.rate)));
    return { kind: "nudge", rate: driver.rate * (1 + nudge) };
  }
  return { kind: "seek", frame: Math.round(t), play: true };
}

// ---- connection ----

export type LiveStatus = "off" | "connecting" | "on";

/** One room on the review service, with reconnects. Messages are sealed with the room's key. */
export class LiveClient {
  private ws: WebSocket | null = null;
  private key: Uint8Array;
  private room: string;
  private retry = 0;
  private timer = 0;
  private closed = false;
  status: LiveStatus = "off";

  constructor(
    private serviceUrl: string,
    keyHex: string,
    private onMsg: (m: LiveMsg) => void,
    private onStatus: (s: LiveStatus) => void
  ) {
    this.key = liveKeyBytes(keyHex);
    this.room = liveRoom(keyHex);
  }

  connect() {
    this.closed = false;
    this.set("connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${this.serviceUrl.replace(/^http/, "ws").replace(/\/$/, "")}/live/${this.room}`);
    } catch {
      this.again();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.set("on");
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      const text = openText(ev.data, this.key);
      if (!text) return;
      try {
        this.onMsg(JSON.parse(text) as LiveMsg);
      } catch {
        // not ours
      }
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (!this.closed) this.again();
    };
    ws.onerror = () => ws.close();
  }

  private again() {
    this.set("connecting");
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.connect(), Math.min(15_000, 500 * 2 ** this.retry++));
  }

  private set(s: LiveStatus) {
    if (s === this.status) return;
    this.status = s;
    this.onStatus(s);
  }

  send(m: LiveMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(sealText(JSON.stringify(m), this.key));
  }

  close() {
    this.closed = true;
    window.clearTimeout(this.timer);
    this.ws?.close();
    this.ws = null;
    this.set("off");
  }
}

export function newPeerId(): string {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Default review service. The browser build and tests point it elsewhere with VITE_SERVICE_URL. */
export function serviceUrl(configured?: string): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SERVICE_URL;
  return configured || env || "https://review.forme.md";
}
