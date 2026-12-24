import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Stroke } from "../types";
import type { Player, PlayerState } from "../player/player";
import type { Layer, Dot } from "./DrawLayer";
import { LiveClient, newPeerId, estimateOffset, driverFrame, followAction, readyCount, sheetParts, type ClockSample, type LiveMsg, type LiveStatus, type Peer, type Ready } from "../lib/live.js";
import { personColor } from "./Avatar.js";

// Live sessions in React, shared by the desktop app and the client viewer.
// Presence runs whenever a room key is known, so you can see "Evan is
// reviewing sh010" and join. Only the driver's playhead matters; followers
// steer their own player toward it (lib/live.ts followAction).

export interface LiveOptions {
  /** Room key (the project's live key, or a client link's key). Null: no live. */
  roomKey: string | null;
  service: string;
  name: string;
  app: "desktop" | "web";
  player: Player | null;
  media: string | null;
  shot: string | null;
  fps: number;
  pstate: PlayerState | null;
  /** What a session you lead is about: everyone fetches these items' copies first. */
  items: string[];
  /** The driver moved to another version: open it. */
  onFollow: (shot: string | null, media: string) => void;
}

export interface Live {
  status: LiveStatus;
  peers: Peer[];
  session: string | null;
  driving: boolean;
  following: boolean;
  driver: Peer | null;
  asks: Peer[];
  /** The session's items (media ids), whoever leads. Empty outside a session. */
  items: string[];
  /** Say how much of the session this computer can play now. */
  report(r: Ready | null): void;
  start(): void;
  join(): void;
  leave(): void;
  end(): void;
  ask(): void;
  give(peer: string): void;
  pointer(p: { x: number; y: number } | null): void;
  drawing(s: Stroke | null): void;
  /** The drawing in progress, whole, after each finished stroke or change. */
  sheet(strokes: Stroke[]): void;
  clearLive(): void;
  overlay: { layers: Layer[]; dots: Dot[]; others: { key: string; frame: number; color: string }[] } | undefined;
  banner: React.ReactNode;
}

export function useLive(o: LiveOptions): Live {
  const me = useMemo(() => newPeerId(), []);
  const [status, setStatus] = useState<LiveStatus>("off");
  const [peers, setPeers] = useState<Map<string, Peer>>(new Map());
  const [session, setSession] = useState<string | null>(null);
  const [driving, setDriving] = useState(false);
  const [asks, setAsks] = useState<string[]>([]);
  const [pointers, setPointers] = useState<Map<string, { media: string; x: number; y: number }>>(new Map());
  const [strokes, setStrokes] = useState<Map<string, { media: string; stroke: Stroke }>>(new Map());
  const [sheets, setSheets] = useState<Map<string, { media: string; strokes: Stroke[] }>>(new Map());
  const [mine, setMine] = useState<Ready | null>(null);
  const client = useRef<LiveClient | null>(null);
  const last = useRef<Extract<LiveMsg, { t: "state" }> | null>(null);
  const clock = useRef<ClockSample[]>([]);
  const offset = useRef(0);
  const met = useRef(new Set<string>());
  const opts = useRef(o);
  opts.current = o;
  const st = useRef({ session, driving, mine });
  st.current = { session, driving, mine };

  const send = useCallback((m: LiveMsg) => client.current?.send(m), []);
  const here = useCallback(() => {
    const { name, app, media, items } = opts.current;
    const { session, driving, mine } = st.current;
    send({ t: "here", peer: me, name: name || "Someone", color: personColor(me), app, session, driving, media, items: driving ? items : undefined, ready: session && mine ? mine : undefined });
  }, [me, send]);

  const driverPeer = useMemo(() => [...peers.values()].find((p) => p.driving && p.session) ?? null, [peers]);
  const following = !!session && !driving;

  const onMsg = useCallback(
    (m: LiveMsg) => {
      const now = Date.now();
      switch (m.t) {
        case "here":
          // Someone new: say who's here at once, so they needn't wait for the next beat.
          if (!met.current.has(m.peer)) {
            met.current.add(m.peer);
            here();
          }
          setPeers((prev) => new Map(prev).set(m.peer, { ...m, seen: now }));
          break;
        case "bye":
          met.current.delete(m.peer);
          setPeers((prev) => {
            const next = new Map(prev);
            next.delete(m.peer);
            return next;
          });
          setSheets((prev) => new Map([...prev].filter(([k]) => k !== m.peer)));
          break;
        case "ping":
          if (m.to === me) send({ t: "pong", peer: me, to: m.peer, id: m.id, t0: m.t0, t1: Date.now() });
          break;
        case "pong":
          if (m.to === me) {
            clock.current.push({ t0: m.t0, t1: m.t1, t2: Date.now() });
            offset.current = estimateOffset(clock.current)?.offset ?? 0;
          }
          break;
        case "state":
          if (st.current.session === m.session && !st.current.driving) {
            last.current = m;
            if (m.media !== opts.current.media) opts.current.onFollow(m.shot ?? null, m.media);
          }
          setPeers((prev) => {
            const p = prev.get(m.peer);
            return p ? new Map(prev).set(m.peer, { ...p, driving: true, session: m.session, media: m.media, seen: now }) : prev;
          });
          break;
        case "pointer":
          setPointers((prev) => {
            const next = new Map(prev);
            if (m.x === null || m.y === null) next.delete(m.peer);
            else next.set(m.peer, { media: m.media, x: m.x, y: m.y });
            return next;
          });
          break;
        case "stroke":
          setStrokes((prev) => {
            const next = new Map(prev);
            if (m.stroke) next.set(m.peer, { media: m.media, stroke: m.stroke });
            else next.delete(m.peer);
            return next;
          });
          break;
        case "sheet":
          setSheets((prev) => {
            const next = new Map(prev);
            const had = prev.get(m.peer);
            const before = m.from && had?.media === m.media ? had.strokes.slice(0, m.from) : [];
            const strokes = Array.isArray(m.strokes) ? [...before, ...m.strokes].slice(0, 500) : [];
            if (strokes.length) next.set(m.peer, { media: m.media, strokes });
            else next.delete(m.peer);
            return next;
          });
          break;
        case "ask":
          if (st.current.driving) setAsks((a) => (a.includes(m.peer) ? a : [...a, m.peer]));
          break;
        case "give":
          if (m.to === me) {
            setSession(m.session);
            setDriving(true);
            last.current = null;
          } else if (st.current.session === m.session) {
            setDriving(false);
            clock.current = [];
          }
          break;
        case "end":
          if (st.current.session === m.session) {
            setSession(null);
            setDriving(false);
            last.current = null;
          }
          setPeers((prev) => {
            const p = prev.get(m.peer);
            return p ? new Map(prev).set(m.peer, { ...p, driving: false, session: null }) : prev;
          });
          break;
      }
    },
    [me, send, here]
  );

  // Connect while there's a room.
  useEffect(() => {
    if (!o.roomKey) return;
    const c = new LiveClient(o.service, o.roomKey, onMsg, (s) => {
      setStatus(s);
      if (s === "on") window.setTimeout(here, 50);
    });
    client.current = c;
    c.connect();
    const beat = window.setInterval(() => {
      here();
      const cutoff = Date.now() - 15_000;
      setPeers((prev) => new Map([...prev].filter(([, p]) => p.seen > cutoff)));
    }, 5000);
    const bye = () => c.send({ t: "bye", peer: me });
    window.addEventListener("beforeunload", bye);
    return () => {
      bye();
      window.removeEventListener("beforeunload", bye);
      window.clearInterval(beat);
      c.close();
      client.current = null;
      met.current.clear();
      setPeers(new Map());
    };
  }, [o.roomKey, o.service, onMsg, here, me]);

  // Said again on every beat too, which is often enough for how far a download is.
  const itemKey = o.items.join();
  useEffect(() => here(), [session, driving, o.media, o.name, itemKey, mine?.have, mine?.of, here]);

  // Driving: tell everyone where we are on every change, and every second while playing.
  const sendState = useCallback(() => {
    const { player, media, shot } = opts.current;
    if (!st.current.driving || !st.current.session || !player || !media) return;
    send({ t: "state", peer: me, session: st.current.session, shot: shot ?? undefined, media, frame: player.clockFrame(), playing: player.state.playing, rate: player.state.rate, at: Date.now() });
  }, [me, send]);
  useEffect(() => {
    if (!driving) return;
    sendState();
  }, [driving, o.pstate?.playing, o.pstate?.rate, o.media, o.pstate?.playing ? 0 : o.pstate?.frame, sendState]);
  useEffect(() => {
    if (!driving) return;
    const t = window.setInterval(sendState, 1000);
    return () => window.clearInterval(t);
  }, [driving, sendState]);

  // Following: steer toward the driver four times a second.
  useEffect(() => {
    if (!following) return;
    const t = window.setInterval(() => {
      const s = last.current;
      const { player, media, fps } = opts.current;
      if (!s || !player || s.media !== media) return;
      const target = driverFrame(s, fps, Date.now(), offset.current);
      const a = followAction({ frame: player.clockFrame(), playing: player.state.playing }, target, s, player.count);
      if (a.kind === "seek") {
        if (a.play) {
          void player.seek(a.frame).then(() => player.play(s.rate));
        } else {
          if (player.state.playing) player.pause();
          void player.seek(a.frame);
        }
      } else if (Math.abs(player.state.rate - a.rate) > 1e-4) player.setRate(a.rate);
    }, 250);
    return () => window.clearInterval(t);
  }, [following]);

  const measure = useCallback(
    (driver: string) => {
      clock.current = [];
      for (let i = 0; i < 5; i += 1) window.setTimeout(() => send({ t: "ping", peer: me, to: driver, id: i, t0: Date.now() }), i * 120);
    },
    [me, send]
  );

  const start = () => {
    setSession(`s${newPeerId()}`);
    setDriving(true);
    setAsks([]);
  };
  const join = () => {
    if (!driverPeer?.session) return;
    setSession(driverPeer.session);
    setDriving(false);
    measure(driverPeer.peer);
  };
  const leave = () => {
    setSession(null);
    setDriving(false);
    last.current = null;
    opts.current.player?.setRate(1);
  };
  const end = () => {
    if (session) send({ t: "end", peer: me, session });
    leave();
  };
  const ask = () => send({ t: "ask", peer: me });
  const give = (peer: string) => {
    if (!session) return;
    send({ t: "give", peer: me, to: peer, session });
    setDriving(false);
    setAsks([]);
    measure(peer);
  };
  const pointer = (p: { x: number; y: number } | null) => {
    if (!session || !o.media) return;
    send({ t: "pointer", peer: me, media: o.media, x: p?.x ?? null, y: p?.y ?? null });
  };
  const throttle = useRef(0);
  const drawing = (s: Stroke | null) => {
    if (!session || !o.media) return;
    const now = performance.now();
    if (s && now - throttle.current < 50) return;
    throttle.current = now;
    send({ t: "stroke", peer: me, media: o.media, stroke: s });
  };
  const sheet = (list: Stroke[]) => {
    if (!session || !o.media) return;
    for (const part of sheetParts(list)) send({ t: "sheet", peer: me, media: o.media, ...part });
  };
  const clearLive = () => session && o.media && send({ t: "stroke", peer: me, media: o.media, stroke: null });

  const list = [...peers.values()];
  const inSession = list.filter((p) => session && p.session === session);
  const leaderItems = driverPeer?.session === session ? driverPeer?.items : undefined;
  const itemsNow = !session ? "" : driving ? itemKey : leaderItems ? leaderItems.join() : o.media ?? "";
  const items = useMemo(() => itemsNow.split(",").filter(Boolean), [itemsNow]);
  const report = useCallback((r: Ready | null) => setMine((m) => (m?.have === r?.have && m?.of === r?.of && m?.pct === r?.pct ? m : r)), []);
  const overlay = session
    ? {
        layers: [
          ...[...sheets].filter(([, v]) => v.media === o.media).map(([k, v]) => ({ key: `sheet-${k}`, strokes: v.strokes })),
          ...[...strokes].filter(([, v]) => v.media === o.media).map(([k, v]) => ({ key: `live-${k}`, strokes: [v.stroke] }))
        ],
        dots: [...pointers].filter(([, v]) => v.media === o.media).map(([k, v]) => ({ key: k, x: v.x, y: v.y, label: peers.get(k)?.name ?? "", color: peers.get(k)?.color ?? personColor(k) })),
        others: []
      }
    : undefined;

  const askers = asks.map((a) => peers.get(a)).filter((p): p is Peer => !!p);
  const count = readyCount([{ name: "You", ready: mine ?? undefined }, ...inSession]);
  const readiness = inSession.length > 0 && count.of > 1 && (
    <span className="live-ready" data-testid="live-ready" title={count.waiting.length ? `Still getting the review copies: ${count.waiting.join(", ")}. You can start anyway; they catch up.` : "Everyone has the review copies."}>
      {count.ready === count.of ? "Everyone's ready" : `${count.ready} of ${count.of} ready`}
    </span>
  );
  const getting = mine && mine.have < mine.of && (
    <span className="live-ready" data-testid="live-getting">
      {mine.of > 1 ? `Getting the review copies, ${mine.have} of ${mine.of}` : "Getting the review copy"} ({Math.round(mine.pct * 100)}%)
    </span>
  );
  let banner: React.ReactNode = null;
  if (driving) {
    banner = (
      <div className="live-banner is-driving" data-testid="live-banner">
        <span className="live-dot" /> You're leading the review{inSession.length ? ` · ${inSession.map((p) => p.name).join(", ")} following` : " · waiting for people to join"}
        {readiness}
        {askers.map((p) => (
          <button key={p.peer} className="link" onClick={() => give(p.peer)}>
            Hand over to {p.name}
          </button>
        ))}
        <button className="link" onClick={end}>
          End session
        </button>
      </div>
    );
  } else if (following) {
    banner = (
      <div className="live-banner" data-testid="live-banner">
        <span className="live-dot" /> Following {driverPeer?.name ?? "the session"}
        {getting}
        {readiness}
        <button className="link" onClick={ask}>
          Ask to lead
        </button>
        <button className="link" onClick={leave}>
          Leave
        </button>
      </div>
    );
  } else if (driverPeer) {
    banner = (
      <div className="live-banner is-invite" data-testid="live-banner">
        <span className="live-dot" /> {driverPeer.name} is leading a review
        <button className="btn is-small" data-testid="join-session" onClick={join}>
          Join
        </button>
      </div>
    );
  }

  return { status, peers: list, session, driving, following, driver: driverPeer, asks: askers, items, report, start, join, leave, end, ask, give, pointer, drawing, sheet, clearLive, overlay, banner };
}
