import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LeftOut, MediaItem, ProxyProgress, QueuedJob, Shot } from "../types";
import type { Note, ReviewState } from "../lib/state";
import type { Maybe } from "../lib/versions";
import type { Prefs } from "../lib/prefs";
import { chipsOf, factsOf, foundNote, matchesFilter, matchesQuery, NO_FILTER, rowsOf, STATUS_NAMES, type Filter, type Order } from "../lib/browse.js";
import type { Hit } from "../lib/lists";
import type { Row } from "../lib/browse";
import { everyFile } from "../lib/stacks.js";
import { FilterBar } from "./FilterBar.js";
import { ListPane } from "./ListPane.js";
import { ListsSection } from "./ListsSection.js";
import { ShotRows } from "./ShotRows.js";
import { LeftOutList, PrepHeader } from "./ShotListParts.js";
import type { Lists } from "./useLists";

interface Props {
  title: string;
  /** The other projects opened here. */
  onProjects: () => void;
  shots: Shot[];
  state: ReviewState;
  progress: Record<string, ProxyProgress>;
  queue: QueuedJob[];
  downloads: Record<string, number>;
  checking: number;
  loading: boolean;
  leftOut: LeftOut[];
  /** Pairs that may be one shot, to ask about. */
  maybe: Maybe[];
  onSame: (a: Shot, b: Shot) => void;
  onDifferent: (b: Shot) => void;
  /** Not a version of this shot after all. */
  onTakeOut: (shot: Shot, item: MediaItem) => void;
  order: Order;
  group: boolean;
  onPrefs: (p: Partial<Prefs>) => void;
  /** Correct a shot's versions. */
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
  lists: Lists;
  onPick: (shot: Shot, item?: MediaItem) => void;
  /** Go to a note the search found. */
  onNote: (n: Note) => void;
  /** Play the open list through, from its first file. */
  onPlayList: () => void;
  onShareList: () => void;
}

export const STATUS_LABEL = STATUS_NAMES;

/** Memoized: the screen re-renders with every frame while playing or dragging, the list only when its own props change. */
export const ShotList = memo(function ShotList(props: Props) {
  const { title, onProjects, shots, state, progress, queue, checking, loading, leftOut, order, group, onPrefs, onRetry, onRecheck, ready, unread, current, item, lists, onPick, onPlayList, onShareList } = props;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  /** Files being dragged, for a list to take. */
  const [carrying, setCarrying] = useState<MediaItem[] | null>(null);
  const files = useMemo(() => everyFile(shots).filter((r) => !r.copy).length, [shots]);
  const facts = useMemo(() => factsOf(state, ready, unread), [ready, unread, state]);
  const filtering = !!query.trim() || chipsOf(filter).length > 0;
  const { open } = lists;
  const rows = useMemo(() => (open ? [] : rowsOf(shots, { query, filter, order, group }, facts)), [open, shots, query, filter, order, group, facts]);
  const matches = useCallback(
    ({ shot, item: v }: Hit) => {
      const row = { shot, item: v, versions: [v] };
      return matchesQuery(row, query, facts.notes) && matchesFilter(row, filter, facts);
    },
    [query, filter, facts]
  );
  /** The note a row is found by, when it isn't by its name. */
  const found = (row: Row) => foundNote(row, query, facts.notes);

  // Picking a shot closes the last one's stack: the row you clicked stays where it was.
  const scroller = useRef<HTMLDivElement>(null);
  const held = useRef<{ row: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const h = held.current;
    held.current = null;
    if (h && scroller.current) scroller.current.scrollTop += h.row.getBoundingClientRect().top - h.top;
  }, [current]);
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
      <ListsSection lists={lists} files={files} carrying={carrying} onDrop={() => setCarrying(null)} />
      <FilterBar
        query={query}
        onQuery={setQuery}
        filter={filter}
        onFilter={setFilter}
        {...(!open && { order, onOrder: (o: Order) => onPrefs({ order: o }), group, onGroup: (on: boolean) => onPrefs({ groupVersions: on }) })}
      />
      <PrepHeader shots={shots} progress={progress} queue={queue} checking={checking} onPick={onPick} />
      <div className="shots" ref={scroller}>
        {open ? (
          <ListPane
            {...props}
            key={open.list.id}
            open={open}
            reading={loading || checking > 0}
            matches={matches}
            found={found}
            filtering={filtering}
            onPick={(h) => onPick(h.shot, h.item)}
            onPlay={onPlayList}
            onShare={onShareList}
            onCarry={setCarrying}
          />
        ) : (
          <>
            {filtering && rows.length > 0 && (
              <div className="found" data-testid="found">
                {rows.length} found
              </div>
            )}
            {!rows.length && (
              <div className="empty">
                {!shots.length ? (
                  "No movies or stills in this folder yet. Drop some in and they'll show up here."
                ) : (
                  <>
                    Nothing matches.{" "}
                    <button className="link" onClick={() => (setQuery(""), setFilter(NO_FILTER))}>
                      Show every file
                    </button>
                  </>
                )}
              </div>
            )}
            <ShotRows
              {...props}
              rows={rows}
              found={found}
              act={lists.act}
              onPick={(s, v, row) => {
                held.current = { row, top: row.getBoundingClientRect().top };
                onPick(s, v);
              }}
              onCarry={setCarrying}
            />
            <LeftOutList leftOut={leftOut} onRetry={onRetry} onRecheck={onRecheck} />
          </>
        )}
      </div>
    </nav>
  );
});
