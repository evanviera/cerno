import { useEffect, useMemo, useRef, useState } from "react";
import type { Backend, CopyState } from "../ipc";
import type { Project } from "./useProject";
import type { Live } from "./useLive";

// Getting ready for a live session: the session's review copies come to this
// computer first (made first if they're in line here, downloaded if a cloud
// drive has them online only), and everyone sees how many people are ready.
// The leader can start anyway; whoever is still waiting sees the poster frame
// and catches up.

type Where = CopyState | "failed";

const RETRY_MS = 15_000;

export function useSessionCopies(backend: Backend, project: Project, live: Live, current: string | null) {
  const { root, metas, prioritize, queue } = project;
  const { items, report } = live;
  const [where, setWhere] = useState<Record<string, Where>>({});
  const [pct, setPct] = useState(0);
  const want = items.join();

  // Look again when the session's items change, or copies arrive.
  useEffect(() => {
    const ids = want ? want.split(",") : [];
    if (!ids.length) {
      setWhere({});
      return;
    }
    let dead = false;
    void backend.copiesHere(root, ids).then(
      // What a download just brought stays "here", even where a cloud drive keeps calling the file online only.
      (states) => !dead && setWhere((was) => Object.fromEntries(ids.map((id, i) => [id, was[id] === "here" && states[i] === "cloud" ? "here" : states[i]]))),
      () => {}
    );
    return () => {
      dead = true;
    };
  }, [backend, root, want, metas]);

  // Copies still to be made here go to the front of the line, once each, in the session's order.
  const moved = useRef(new Set<string>());
  useEffect(() => {
    if (!want) moved.current.clear();
    const first = items.filter((id) => where[id] === "none" && !moved.current.has(id) && queue.some((j) => j.id === id));
    for (const id of first.reverse()) {
      moved.current.add(id);
      prioritize(id);
    }
  }, [items, want, where, queue, prioritize]);

  // Download what's online only, one item at a time, the one on screen first.
  const next = useMemo(() => [current, ...items].find((id): id is string => !!id && where[id] === "cloud") ?? null, [current, items, where]);
  useEffect(() => {
    if (!next) return;
    let dead = false;
    setPct(0);
    const stopEvents = backend.on("copies", (p) => {
      const d = p as { path: string; pct: number };
      if (d.path === next) setPct(d.pct);
    });
    const mark = (w: Where) => !dead && setWhere((was) => (next in was ? { ...was, [next]: w } : was));
    backend.fetchCopies(root, next).then(
      (done) => done && mark("here"),
      () => mark("failed")
    );
    return () => {
      dead = true;
      stopEvents();
      void backend.stopFetching();
    };
  }, [backend, root, next]);

  // A download that failed (offline, out of space) gets another go.
  const failed = items.some((id) => where[id] === "failed");
  useEffect(() => {
    if (!failed) return;
    const t = window.setTimeout(() => setWhere((was) => Object.fromEntries(Object.entries(was).map(([id, w]) => [id, w === "failed" ? "cloud" : w]))), RETRY_MS);
    return () => window.clearTimeout(t);
  }, [failed]);

  const known = items.length > 0 && items.every((id) => where[id]);
  const have = items.filter((id) => where[id] === "here").length;
  const part = next ? pct : 0;
  useEffect(() => {
    report(known ? { have, of: items.length, pct: Math.min(1, (have + part) / items.length) } : null);
  }, [report, known, have, part, items.length]);
}
