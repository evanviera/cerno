import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ShareInfo } from "../lib/events";
import type { Live } from "./useLive";
import { LiveClient, type LiveMsg, type Peer } from "../lib/live.js";

// Sessions with clients. A client link has a live room of its own, so a client
// never sees the team's. While a project is open the app listens in on its
// links' rooms (it says nothing there): a client who has a link open shows up
// in the Session menu, and a session a client starts is one click to join. The
// app only enters a link's room for as long as the session lasts.
//
// A session on a link is open to both sides: everyone on the team who has the
// project open listens in on the same rooms, so they're asked to join there
// too. If the leader takes a running session to a link's room, or to another
// one, the people following go along.

/** Listen in on at most this many links, the latest ones. */
const MAX_ROOMS = 20;
const GONE_MS = 15_000;
/** How long to wait for the leader's word after going to their room. */
const JOIN_MS = 15_000;
/** Someone we followed who shows up leading in a link's room this soon after is followed there. */
const MOVED_MS = 10_000;

export interface LinkRoom {
  link: ShareInfo;
  people: Peer[];
  leader: Peer | null;
}

export interface LinkSessions {
  rooms: LinkRoom[];
  /** The link whose room we're in, if any. */
  current: ShareInfo | null;
  /** Lead a session open to the team and this link; one you lead already moves there with everyone in it. */
  start(link: ShareInfo): void;
  /** Join the session someone leads on this link. */
  join(link: ShareInfo): void;
  banner: React.ReactNode;
}

interface Options {
  service: string;
  links: ShareInfo[];
  live: Live;
  /** The link whose room `live` is in; null: the team's. */
  link: ShareInfo | null;
  setLink: (l: ShareInfo | null) => void;
  /** The version on screen, and a way to open another. */
  media: string | null;
  open: (media: string) => void;
}

/** Who's in each link's room, as heard from outside. */
function useLinkRooms(service: string, links: ShareInfo[]): LinkRoom[] {
  const [heard, setHeard] = useState<Record<string, Peer[]>>({});
  const clients = useRef(new Map<string, LiveClient>());

  useEffect(() => {
    const want = new Set(links.map((l) => l.id));
    const change = (id: string, f: (was: Peer[]) => Peer[]) => setHeard((all) => ({ ...all, [id]: f(all[id] ?? []) }));
    for (const [id, c] of clients.current) {
      if (want.has(id)) continue;
      c.close();
      clients.current.delete(id);
      change(id, () => []);
    }
    for (const { id, key } of links) {
      if (clients.current.has(id)) continue;
      const onMsg = (m: LiveMsg) => {
        if (m.t === "here") change(id, (was) => [...was.filter((p) => p.peer !== m.peer), { ...m, seen: Date.now() }]);
        else if (m.t === "bye") change(id, (was) => was.filter((p) => p.peer !== m.peer));
        else if (m.t === "end") change(id, (was) => was.map((p) => (p.session === m.session ? { ...p, session: null, driving: false } : p)));
      };
      const c = new LiveClient(service, key, onMsg, () => {});
      clients.current.set(id, c);
      c.connect();
    }
  }, [service, links]);

  useEffect(() => {
    const open = clients.current;
    const t = window.setInterval(() => {
      const cutoff = Date.now() - GONE_MS;
      setHeard((all) => (Object.values(all).some((ps) => ps.some((p) => p.seen <= cutoff)) ? Object.fromEntries(Object.entries(all).map(([k, ps]) => [k, ps.filter((p) => p.seen > cutoff)])) : all));
    }, 5000);
    return () => {
      window.clearInterval(t);
      for (const c of open.values()) c.close();
      open.clear();
    };
  }, [service]);

  return useMemo(() => links.map((link) => ({ link, people: heard[link.id] ?? [], leader: heard[link.id]?.find((p) => p.driving && p.session) ?? null })), [links, heard]);
}

export function useLinkSessions({ service, links, live, link, setLink, media, open }: Options): LinkSessions {
  // The list is made anew with every event; the rooms only change with the links.
  const ids = links.map((l) => l.id).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const listen = useMemo(() => links.slice(-MAX_ROOMS), [ids]);
  const rooms = useLinkRooms(service, listen);
  const [joining, setJoining] = useState(false);

  const enter = useCallback(
    (l: ShareInfo) => {
      if (live.driving) live.end();
      else if (live.session) live.leave();
      setLink(l);
    },
    [live, setLink]
  );
  const start = (l: ShareInfo) => {
    enter(l);
    setJoining(false);
    // The client only has the link's versions: begin on one of them.
    if (l.media.length && !(media && l.media.includes(media))) open(l.media[0]);
    live.start();
  };
  const join = (l: ShareInfo) => {
    enter(l);
    setJoining(true);
  };

  // In the link's room: join as soon as its leader is heard, or go back. (Right
  // after the change `live.driver` can still be whoever led in the last room.)
  const leader = rooms.find((r) => r.link.id === link?.id)?.leader;
  const leading = !!leader && leader.peer === live.driver?.peer;
  useEffect(() => {
    if (!joining) return;
    if (live.session) {
      setJoining(false);
      return;
    }
    if (link && live.status === "on" && leading) {
      live.join();
      return;
    }
    const t = window.setTimeout(() => {
      setJoining(false);
      setLink(null);
    }, JOIN_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joining, live.session, live.status, leading, link, setLink]);

  // Out of the session: back to the team's room.
  const was = useRef<string | null>(null);
  const followed = useRef<{ peer: string; at: number } | null>(null);
  const [moved, setMoved] = useState(0);
  useEffect(() => {
    if (live.following && live.driver) followed.current = { peer: live.driver.peer, at: 0 };
    else if (live.driving) followed.current = null;
    if (was.current && !live.session && !joining) {
      // Whoever leaves still hears the leader; when the leader ended it, nobody leads.
      if (followed.current) followed.current = live.driver ? null : { ...followed.current, at: Date.now() };
      setMoved((n) => n + 1);
      setLink(null);
    }
    was.current = live.session;
  }, [live.session, live.following, live.driving, live.driver, joining, setLink]);

  // The leader took the session to a link's room: go along.
  useEffect(() => {
    const f = followed.current;
    if (!f?.at || live.session || joining) return;
    if (Date.now() - f.at > MOVED_MS) {
      followed.current = null;
      return;
    }
    const room = rooms.find((r) => r.leader?.peer === f.peer);
    if (!room) return;
    followed.current = null;
    join(room.link);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rooms, moved, live.session, joining]);

  const calls = rooms.filter((r) => r.leader && r.link.id !== link?.id);
  const outside = !!link && !!live.session && live.driving && !!media && !link.media.includes(media);
  const banner = (
    <>
      {calls.map((r) => (
        <div key={r.link.id} className="live-banner is-invite" data-testid="link-invite">
          <span className="live-dot" /> {r.leader!.name} {r.leader!.app === "web" ? "started a session on" : "is leading a review with"} the client link "{r.link.title}"
          <button className="btn is-small" data-testid="join-link" title={live.session ? "Leaves the session you're in" : undefined} onClick={() => join(r.link)}>
            {live.session ? "Switch to it" : "Join"}
          </button>
        </div>
      ))}
      {link && (live.session || joining) && (
        <div className="live-banner is-client" data-testid="link-room">
          {joining ? `Joining the session on "${link.title}"…` : `Open to the team and the client link "${link.title}".`}
          {outside && " This version isn't in the link, so clients stay on the last one they had."}
        </div>
      )}
    </>
  );
  return { rooms, current: link, start, join, banner };
}
