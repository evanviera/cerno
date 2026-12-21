import { memo, useMemo, useState } from "react";
import type { LeftOut, MediaItem, ProxyProgress, QueuedJob, Shot } from "../types";
import type { ReviewList, ReviewState } from "../lib/state";
import { statusOf } from "../lib/state.js";
import { latest } from "../lib/shots.js";
import type { Maybe } from "../lib/versions";
import { LeftOutList, MaybeList, PrepBar, PrepHeader, prepOf, ShotName } from "./ShotListParts.js";

interface Props {
  title: string;
  shots: Shot[];
  state: ReviewState;
  progress: Record<string, ProxyProgress>;
  queue: QueuedJob[];
  checking: number;
  leftOut: LeftOut[];
  /** Pairs that may be one shot, to ask about. */
  maybe: Maybe[];
  onSame: (a: Shot, b: Shot) => void;
  onDifferent: (b: Shot) => void;
  /** Correct a shot's versions (right-click). */
  onVersions: (shot: Shot) => void;
  onRetry: (item: MediaItem) => void;
  onRecheck: (item: MediaItem) => void;
  ready: (id: string) => boolean;
  poster: (item: MediaItem) => string | null;
  unread: (item: MediaItem) => boolean;
  /** An unread note that @mentions you. */
  mentioned?: (item: MediaItem) => boolean;
  current: string | null;
  list: ReviewList | null;
  onPick: (shot: Shot, item?: MediaItem) => void;
  onPickList: (list: ReviewList | null) => void;
  onNewList: () => void;
}

export const STATUS_LABEL = { review: "In review", changes: "Needs changes", approved: "Approved" } as const;

/** "MP4", "EXR sequence": so a movie named like a project file reads as a movie. */
function typeOf(item: MediaItem): string {
  const ext = (item.paths[0] ?? item.name).split(".").pop()?.toUpperCase() ?? "";
  return item.kind === "sequence" ? `${ext} sequence` : ext;
}

/** Memoized: the screen re-renders with every frame while playing or dragging, the list only when its own props change. */
export const ShotList = memo(function ShotList({
  title,
  shots,
  state,
  progress,
  queue,
  checking,
  leftOut,
  maybe,
  onSame,
  onDifferent,
  onVersions,
  onRetry,
  onRecheck,
  ready,
  poster,
  unread,
  mentioned,
  current,
  list,
  onPick,
  onPickList,
  onNewList
}: Props) {
  const busy = Object.values(progress).some((p) => p.state === "making");
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    let out = shots;
    if (list) {
      const ids = new Set(list.items);
      out = out.filter((s) => s.versions.some((v) => ids.has(v.id)));
    }
    const q = query.trim().toLowerCase();
    if (q) out = out.filter((s) => s.name.toLowerCase().includes(q) || s.dir.toLowerCase().includes(q));
    return out;
  }, [shots, list, query]);

  let lastDir: string | null = null;
  return (
    <nav className="shot-list" data-testid="shot-list">
      <header className="side-head">
        <span className="side-title" title={title}>
          {title}
        </span>
      </header>
      <div className="side-search">
        <input placeholder="Find a shot" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      </div>
      <div className="side-section">
        <div className="side-label">
          Review lists
          <button className="icon-btn" title="New review list" onClick={onNewList}>
            +
          </button>
        </div>
        <button className={`side-row ${!list ? "is-on" : ""}`} onClick={() => onPickList(null)}>
          All shots <span className="side-count">{shots.length}</span>
        </button>
        {state.lists.map((l) => (
          <button key={l.id} className={`side-row ${list?.id === l.id ? "is-on" : ""}`} onClick={() => onPickList(l)} data-testid="list-row">
            {l.name} <span className="side-count">{l.items.length}</span>
          </button>
        ))}
      </div>
      <PrepHeader shots={shots} progress={progress} queue={queue} checking={checking} onPick={onPick} />
      <div className="shots">
        {shown.length === 0 && <div className="empty">{shots.length ? "Nothing matches." : "No movies or stills in this folder yet. Drop some in and they'll show up here."}</div>}
        {shown.map((s) => {
          const versions = list ? s.versions.filter((v) => list.items.includes(v.id)) : s.versions;
          const top = list ? (versions[versions.length - 1] ?? latest(s)) : latest(s);
          const status = top.id ? statusOf(state, top.id) : "review";
          const prep = prepOf(top, progress[top.id], ready(top.id), queue, busy);
          const img = poster(top);
          const header = s.dir !== lastDir ? s.dir : null;
          lastDir = s.dir;
          return (
            <div key={s.key}>
              {header && <div className="dir-label">{header}</div>}
              <button
                className={`shot ${current === s.key ? "is-on" : ""}`}
                onClick={() => onPick(s, list ? top : undefined)}
                onContextMenu={(e) => (e.preventDefault(), onVersions(s))}
                data-testid="shot"
                data-shot={s.name}
              >
                <span className="shot-thumb">{img ? <img src={img} alt="" draggable={false} /> : <span className="shot-thumb-empty" />}</span>
                <span className="shot-text">
                  <span className="shot-name" title={top.paths[0]}>
                    {mentioned?.(top) ? (
                      <span className="at-mark" title="A new note mentions you" data-testid="mentioned">
                        @
                      </span>
                    ) : (
                      unread(top) && <span className="dot is-unread" title="New notes" />
                    )}
                    <ShotName shot={s} />
                  </span>
                  <span className="shot-meta">
                    <span className={`dot status-${status}`} title={STATUS_LABEL[status]} />
                    <span className="shot-meta-text">
                      {top.label}
                      <span className="faint"> · {typeOf(top)}</span>
                      {s.versions.length > 1 && <span className="faint"> · {s.versions.length} versions</span>}
                    </span>
                  </span>
                  {prep && <span className="shot-note">{prep.text}</span>}
                  {prep?.pct !== undefined && <PrepBar pct={prep.pct} />}
                </span>
              </button>
            </div>
          );
        })}
        <MaybeList maybe={maybe} shots={shots} onPick={(s) => onPick(s, undefined)} onSame={onSame} onDifferent={onDifferent} />
        <LeftOutList leftOut={leftOut} onRetry={onRetry} onRecheck={onRecheck} />
      </div>
    </nav>
  );
});
