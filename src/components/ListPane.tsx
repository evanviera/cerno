import { useState } from "react";
import type { MediaItem, ProxyProgress, QueuedJob } from "../types";
import type { Note, ReviewState } from "../lib/state";
import { shownStatus } from "../lib/state.js";
import { nameOfRef, type Hit, type ListEntry } from "../lib/lists.js";
import { sizeLabel } from "../lib/reviewable.js";
import { STATUS_NAMES, type Row } from "../lib/browse.js";
import { Cross } from "./Icons.js";
import { pointOf } from "./Popover.js";
import { Breakable, FoundNote, PrepBar, prepOf, Thumb } from "./ShotListParts.js";
import type { Lists, OpenList } from "./useLists";

// An open review list: exactly what's in it, in its order. Rows are dragged
// into place, and the bar on top adds files, plays it through, shares it, and
// gets everything ready to watch.

interface Props {
  open: OpenList;
  lists: Lists;
  state: ReviewState;
  progress: Record<string, ProxyProgress>;
  queue: QueuedJob[];
  downloads: Record<string, number>;
  /** Files still being read, so a missing one may only be late. */
  reading: boolean;
  ready: (id: string) => boolean;
  poster: (item: MediaItem) => string | null;
  unread: (item: MediaItem) => boolean;
  /** The version on screen. */
  item: MediaItem | null;
  /** Search and filters. */
  matches: (hit: Hit) => boolean;
  filtering: boolean;
  /** The note a file was found by, if it wasn't by its name. */
  found: (row: Row) => Note | null;
  onNote: (n: Note) => void;
  onPick: (hit: Hit) => void;
  onPlay: () => void;
  onShare: () => void;
  /** A row is being dragged (onto another list, perhaps). */
  onCarry: (items: MediaItem[] | null) => void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Summary({ entries, state }: { entries: ListEntry[]; state: ReviewState }) {
  const of = (s: "approved" | "changes") => entries.filter((e) => e.hit && shownStatus(state, e.hit.item.id) === s).length;
  const facts = [plural(entries.length, "file"), of("approved") && `${of("approved")} approved`, of("changes") && `${of("changes")} ${of("changes") === 1 ? "needs" : "need"} changes`].filter(Boolean);
  return <div className="list-facts">{facts.join(" · ")}</div>;
}

/** What still has to be downloaded or prepared before all of it plays. */
function GetReady({ open, lists, ready }: Pick<Props, "open" | "lists" | "ready">) {
  const { fetching, act } = lists;
  const waiting = open.entries.flatMap(({ hit }) => (hit && !ready(hit.item.id) ? [hit.item] : []));
  const online = waiting.filter((v) => !v.local);
  if (fetching)
    return (
      <div className="list-wait">
        Downloading {fetching.done + 1} of {fetching.of}.{" "}
        <button className="link" title="The one downloading now is finished first" onClick={act.stopPreparing}>
          Stop after this one
        </button>
      </div>
    );
  if (!waiting.length) return null;
  return (
    <div className="list-wait" data-testid="list-wait">
      {waiting.length === open.entries.length ? "Nothing here is ready to watch yet." : `${waiting.length} of ${open.entries.length} not ready to watch yet.`}{" "}
      <button className="link" data-testid="list-prepare" onClick={act.prepare}>
        {online.length ? `Download and prepare (${sizeLabel(online.reduce((n, v) => n + v.size, 0))})` : "Prepare these first"}
      </button>
    </div>
  );
}

export function ListPane({ open, lists, state, progress, queue, downloads, reading, ready, poster, unread, item, matches, filtering, found, onNote, onPick, onPlay, onShare, onCarry }: Props) {
  const { act } = lists;
  const { entries, list } = open;
  /** The row being dragged, and the gap it's over (0: before the first). */
  const [drag, setDrag] = useState<{ from: number; to: number | null } | null>(null);
  const busy = Object.values(progress).some((p) => p.state === "making");
  const playable = entries.some((e) => e.hit && ready(e.hit.item.id));
  const shown = entries.map((entry, at) => ({ entry, at })).filter(({ entry }) => !filtering || (entry.hit && matches(entry.hit)));
  const stopDrag = () => (setDrag(null), onCarry(null));

  if (!entries.length)
    return (
      <div className="list-empty" data-testid="list-empty">
        <p>
          <b>{list.name}</b> is empty.
        </p>
        <button className="btn is-primary" data-testid="list-add" onClick={act.pickFiles}>
          Add files…
        </button>
        <p>Or, in All files, drag a file onto the list's name, or right-click it.</p>
      </div>
    );

  return (
    <>
      <div className="list-bar">
        <Summary entries={entries} state={state} />
        <div className="list-actions">
          <button className="btn is-small" data-testid="list-add" onClick={act.pickFiles}>
            Add files…
          </button>
          <button className="btn is-small" data-testid="list-play" disabled={!playable} title={playable ? "Play them all, one after another, from the first" : "Nothing in it is ready to watch yet"} onClick={onPlay}>
            Play all
          </button>
          <button className="btn is-small" data-testid="list-share" title="Send this list to a client" onClick={onShare}>
            Share
          </button>
        </div>
        <GetReady open={open} lists={lists} ready={ready} />
      </div>
      {!shown.length && <div className="empty">Nothing in this list matches.</div>}
      {shown.map(({ entry, at }) => {
        const { hit, ref, newer, leftOut } = entry;
        const v = hit?.item;
        const status = v ? shownStatus(state, v.id) : "none";
        const got = v ? downloads[v.paths[0]] : undefined;
        const prep = v ? (got !== undefined ? { text: `Downloading ${Math.round(got * 100)}%`, pct: got } : prepOf(v, progress[v.id], ready(v.id), queue, busy)) : null;
        const by = hit && found({ shot: hit.shot, item: hit.item, versions: [hit.item] });
        const mark = drag?.to === at ? "is-before" : drag?.to === at + 1 && at === entries.length - 1 ? "is-after" : "";
        return (
          <div
            key={ref}
            className={`list-item ${mark} ${drag?.from === at ? "is-dragged" : ""}`}
            data-testid="list-item"
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              const box = e.currentTarget.getBoundingClientRect();
              const to = e.clientY < box.top + box.height / 2 ? at : at + 1;
              if (drag.to !== to) setDrag({ ...drag, to });
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag && drag.to !== null) act.move(drag.from, drag.to);
              stopDrag();
            }}
          >
            <button
              className={`shot ${v && v === item ? "is-on" : ""}`}
              disabled={!hit}
              draggable={!filtering && !!hit}
              title={v?.paths[0]}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "all";
                e.dataTransfer.setData("text/plain", v?.name ?? "");
                setDrag({ from: at, to: null });
                if (v) onCarry([v]);
              }}
              onDragEnd={stopDrag}
              onClick={() => hit && onPick(hit)}
              onContextMenu={(e) => {
                e.preventDefault();
                act.menu({ at: pointOf(e), title: v?.name ?? "this file", items: v ? [v] : [], shot: hit?.shot, entry: { ref, at, of: entries.length } });
              }}
            >
              <span className="list-number">{at + 1}</span>
              <Thumb src={v ? poster(v) : null} />
              <span className="shot-text">
                <span className="file-name">
                  {v && unread(v) && <span className="dot is-unread" title="New notes" />}
                  {hit ? <Breakable name={hit.shot.name} /> : (leftOut?.item.name ?? nameOfRef(ref) ?? "A file that isn't here")}
                </span>
                {v ? (
                  <span className="shot-meta">
                    <span className={`dot status-${status}`} title={STATUS_NAMES[status]} />
                    <span className="shot-meta-text">{v.label}</span>
                  </span>
                ) : (
                  <span className="shot-note">{leftOut ? "Can't be reviewed" : reading ? "Looking for it…" : "Not in the folder any more"}</span>
                )}
                {prep && <span className="shot-note">{prep.text}</span>}
                {prep?.pct !== undefined && <PrepBar pct={prep.pct} />}
              </span>
            </button>
            {by && <FoundNote n={by} onOpen={onNote} />}
            {newer && (
              <button className="link list-newer" data-testid="use-newer" title={`Put ${newer.name} in the list instead of ${v?.label}`} onClick={() => act.useNewer(ref, newer)}>
                {newer.label} is out. Use it
              </button>
            )}
            <button className="list-out" title={`Remove from ${list.name}`} aria-label={`Remove ${v?.name ?? "it"} from ${list.name}`} data-testid="list-out" onClick={() => act.takeOut(ref)}>
              <Cross />
            </button>
          </div>
        );
      })}
    </>
  );
}
