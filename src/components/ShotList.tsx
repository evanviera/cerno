import { memo, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { LeftOut, MediaItem, ProxyProgress, QueuedJob, Shot } from "../types";
import type { ReviewList, ReviewState } from "../lib/state";
import { statusOf } from "../lib/state.js";
import { latest } from "../lib/shots.js";
import type { Maybe } from "../lib/versions";
import type { Prefs } from "../lib/prefs";
import { everyFile } from "../lib/stacks.js";
import { FileList } from "./FileList.js";
import { VersionStack } from "./VersionStack.js";
import { LeftOutList, MaybeAsk, PrepBar, PrepHeader, prepOf, ShotName } from "./ShotListParts.js";

interface Props {
  title: string;
  /** The other projects opened here. */
  onProjects: () => void;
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
  /** Not a version of this shot after all. */
  onTakeOut: (shot: Shot, item: MediaItem) => void;
  view: Prefs["listView"];
  onView: (v: Prefs["listView"]) => void;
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
  /** The version on screen. */
  item: MediaItem | null;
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
  onProjects,
  shots,
  state,
  progress,
  queue,
  checking,
  leftOut,
  maybe,
  onSame,
  onDifferent,
  onTakeOut,
  view,
  onView,
  onVersions,
  onRetry,
  onRecheck,
  ready,
  poster,
  unread,
  mentioned,
  current,
  item,
  list,
  onPick,
  onPickList,
  onNewList
}: Props) {
  const busy = Object.values(progress).some((p) => p.state === "making");
  const [query, setQuery] = useState("");
  /** Stacks opened or closed by hand; otherwise the current shot's is open. */
  const [open, setOpen] = useState<Record<string, boolean>>({});
  /** The shot being dragged, and the one it's over. */
  const [drag, setDrag] = useState<{ from: string; over: string | null } | null>(null);
  const files = useMemo(() => everyFile(shots).length, [shots]);
  const shown = useMemo(() => {
    let out = shots;
    if (list) {
      const ids = new Set(list.items);
      out = out.filter((s) => s.versions.some((v) => ids.has(v.id)));
    }
    const q = query.trim().toLowerCase();
    if (q) out = out.filter((s) => s.name.toLowerCase().includes(q) || s.dir.toLowerCase().includes(q) || s.versions.some((v) => v.name.toLowerCase().includes(q)));
    return out;
  }, [shots, list, query]);

  // Picking a shot closes the last one's stack: the row you clicked stays where it was.
  const scroller = useRef<HTMLDivElement>(null);
  const held = useRef<{ row: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const h = held.current;
    held.current = null;
    if (h && scroller.current) scroller.current.scrollTop += h.row.getBoundingClientRect().top - h.top;
  }, [current]);
  // Stacked by hand: the stack opens, to show what's in it now.
  const stackUp = (a: Shot, b: Shot) => {
    onSame(a, b);
    setOpen((o) => ({ ...o, [a.key]: true }));
  };
  let lastDir: string | null = null;
  return (
    <nav className="shot-list" data-testid="shot-list">
      <header className="side-head">
        <button className="side-title" title={`${title}. Switch or rename projects`} data-testid="project-name" onClick={onProjects}>
          <span>{title}</span>
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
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
      <div className="list-view">
        <div className="seg is-wide" role="tablist" aria-label="Show">
          <button
            role="tab"
            aria-selected={view === "shots"}
            className={view === "shots" ? "is-on" : ""}
            data-testid="view-shots"
            title="One row a shot, with its versions stacked"
            onClick={() => onView("shots")}
          >
            Shots <span className="faint">{shots.length}</span>
          </button>
          <button
            role="tab"
            aria-selected={view === "files"}
            className={view === "files" ? "is-on" : ""}
            data-testid="view-files"
            title="Every file on its own, as it is in the folder"
            onClick={() => onView("files")}
          >
            Files <span className="faint">{files}</span>
          </button>
        </div>
      </div>
      <div className="shots" ref={scroller}>
        {view === "files" && <FileList shots={shots} query={query} only={list?.items ?? null} current={item} poster={poster} onPick={onPick} />}
        {view === "shots" && shown.length === 0 && <div className="empty">{shots.length ? "Nothing matches." : "No movies or stills in this folder yet. Drop some in and they'll show up here."}</div>}
        {view === "shots" &&
          shown.map((s) => {
            const versions = list ? s.versions.filter((v) => list.items.includes(v.id)) : s.versions;
            const top = list ? (versions[versions.length - 1] ?? latest(s)) : latest(s);
            const status = top.id ? statusOf(state, top.id) : "review";
            const prep = prepOf(top, progress[top.id], ready(top.id), queue, busy);
            const img = poster(top);
            const header = s.dir !== lastDir ? s.dir : null;
            lastDir = s.dir;
            const stacked = versions.length > 1;
            const isOpen = stacked && (open[s.key] ?? current === s.key);
            const ask = maybe.find((m) => m.b === s.key);
            const askOf = ask && shots.find((x) => x.key === ask.a);
            const dropping = !!drag && drag.from !== s.key && drag.over === s.key;
            const from = drag && drag.from !== s.key ? shots.find((x) => x.key === drag.from) : undefined;
            // Drag a shot onto another one to stack them.
            const drops = {
              onDragOver: (e: DragEvent) => {
                if (!from) return;
                e.preventDefault();
                if (drag?.over !== s.key) setDrag({ from: from.key, over: s.key });
              },
              onDrop: (e: DragEvent) => {
                if (!from) return;
                e.preventDefault();
                setDrag(null);
                stackUp(s, from);
              }
            };
            return (
              <div key={s.key}>
                {header && <div className="dir-label">{header}</div>}
                <div className={`shot-row ${stacked ? "is-stack" : ""} ${isOpen ? "is-open" : ""} ${dropping ? "is-drop" : ""}`} {...drops}>
                  <button
                    className={`shot ${current === s.key ? "is-on" : ""}`}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", s.name);
                      setDrag({ from: s.key, over: null });
                    }}
                    onDragEnd={() => setDrag(null)}
                    onClick={(e) => {
                      held.current = { row: e.currentTarget, top: e.currentTarget.getBoundingClientRect().top };
                      onPick(s, list ? top : undefined);
                    }}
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
                          versions.some(unread) && <span className="dot is-unread" title="New notes" />
                        )}
                        <ShotName shot={s} />
                      </span>
                      <span className="shot-meta">
                        <span className={`dot status-${status}`} title={STATUS_LABEL[status]} />
                        <span className="shot-meta-text">
                          {dropping ? (
                            "Drop to stack as versions"
                          ) : (
                            <>
                              {top.label}
                              <span className="faint"> · {stacked ? `${versions.length} versions` : typeOf(top)}</span>
                            </>
                          )}
                        </span>
                      </span>
                      {prep && <span className="shot-note">{prep.text}</span>}
                      {prep?.pct !== undefined && <PrepBar pct={prep.pct} />}
                    </span>
                  </button>
                  {stacked && (
                    <button
                      className="stack-toggle"
                      aria-expanded={isOpen}
                      aria-label={isOpen ? `Hide ${s.name}'s versions` : `Show ${s.name}'s versions`}
                      title={isOpen ? "Hide versions" : "Show versions"}
                      data-testid="stack-toggle"
                      onClick={() => setOpen((o) => ({ ...o, [s.key]: !isOpen }))}
                    >
                      {isOpen ? "▾" : "▸"}
                    </button>
                  )}
                </div>
                {isOpen && (
                  <VersionStack
                    shot={s}
                    versions={versions}
                    current={current === s.key ? item : null}
                    statusOf={(v) => statusOf(state, v.id)}
                    statusLabel={STATUS_LABEL}
                    unread={unread}
                    onPick={(v) => onPick(s, v)}
                    onTakeOut={(v) => onTakeOut(s, v)}
                    onEdit={() => onVersions(s)}
                  />
                )}
                {askOf && <MaybeAsk of={askOf} shot={s} onSame={stackUp} onDifferent={onDifferent} />}
              </div>
            );
          })}
        <LeftOutList leftOut={leftOut} onRetry={onRetry} onRecheck={onRecheck} />
      </div>
    </nav>
  );
});
