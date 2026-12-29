import { useState, type DragEvent, type MouseEvent } from "react";
import type { MediaItem, ProxyProgress, QueuedJob, Shot } from "../types";
import type { Note, ReviewState } from "../lib/state";
import { shownStatus } from "../lib/state.js";
import type { Maybe } from "../lib/versions";
import { dayLabel, folderOfRow, STATUS_NAMES, type Order, type Row } from "../lib/browse.js";
import { refOf } from "../lib/lists.js";
import { VersionStack } from "./VersionStack.js";
import { pointOf } from "./Popover.js";
import { Chevron } from "./Icons.js";
import { Breakable, FoundNote, MaybeAsk, PrepBar, prepOf, Thumb } from "./ShotListParts.js";
import type { ListActions } from "./useLists";

// "All files": one row a file, with its other versions folded in under it (or
// every version on its own), under the folder or the day it's from.

interface Props {
  rows: Row[];
  /** The note a row was found by, if it wasn't by its name. */
  found: (row: Row) => Note | null;
  onNote: (n: Note) => void;
  shots: Shot[];
  order: Order;
  group: boolean;
  state: ReviewState;
  progress: Record<string, ProxyProgress>;
  queue: QueuedJob[];
  downloads: Record<string, number>;
  /** Pairs that may be one shot, to ask about. */
  maybe: Maybe[];
  onSame: (a: Shot, b: Shot) => void;
  onDifferent: (b: Shot) => void;
  onTakeOut: (shot: Shot, item: MediaItem) => void;
  onVersions: (shot: Shot) => void;
  ready: (id: string) => boolean;
  poster: (item: MediaItem) => string | null;
  unread: (item: MediaItem) => boolean;
  mentioned?: (item: MediaItem) => boolean;
  current: string | null;
  item: MediaItem | null;
  onPick: (shot: Shot, item: MediaItem | undefined, row: HTMLElement) => void;
  act: ListActions;
  /** Files being dragged: onto a list, or onto another file to stack them. */
  onCarry: (items: MediaItem[] | null) => void;
}

/** "MP4", "EXR sequence": so a movie named like a project file reads as a movie. */
function typeOf(item: MediaItem): string {
  const ext = (item.paths[0] ?? item.name).split(".").pop()?.toUpperCase() ?? "";
  return item.kind === "sequence" ? `${ext} sequence` : ext;
}

export function ShotRows({ rows, found, onNote, shots, order, group, state, progress, queue, downloads, maybe, onSame, onDifferent, onTakeOut, onVersions, ready, poster, unread, mentioned, current, item, onPick, act, onCarry }: Props) {
  const busy = Object.values(progress).some((p) => p.state === "making");
  /** Stacks opened or closed by hand; otherwise the current shot's is open. */
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  /** The shot being dragged, and the one it's over. */
  const [drag, setDrag] = useState<{ from: string; over: string | null } | null>(null);
  // Stacked by hand: the stack opens, to show what's in it now.
  const stackUp = (a: Shot, b: Shot) => {
    onSame(a, b);
    setOpen((o) => ({ ...o, [a.key]: true }));
  };
  const stopDrag = () => (setDrag(null), onCarry(null));
  const headOf = (r: Row) => (order === "folder" ? folderOfRow(r, group) : order === "recent" ? dayLabel(r.item.mtime) : "");
  const under = new Map<string, number>();
  for (const r of rows) under.set(headOf(r), (under.get(headOf(r)) ?? 0) + 1);
  const menuOf = (e: MouseEvent<HTMLElement>, shot: Shot, v: MediaItem) => {
    e.preventDefault();
    act.menu({ at: pointOf(e), title: v.name, items: [v], shot });
  };

  let lastHead: string | null = null;
  return rows.map((row) => {
    const { shot: s, item: top, versions } = row;
    const head = headOf(row);
    const header = head !== lastHead ? head : null;
    lastHead = head;
    const isFolded = !!folded[head];
    const title = header && (
      <button
        className="dir-label"
        aria-expanded={!isFolded}
        data-testid="folder"
        title={isFolded ? "Show what's in it" : "Fold it away. Right-click to add all of it to a list"}
        onClick={() => setFolded((f) => ({ ...f, [head]: !isFolded }))}
        onContextMenu={(e) => {
          e.preventDefault();
          act.menu({ at: pointOf(e), title: `all of ${head}`, items: rows.filter((r) => headOf(r) === head).map((r) => r.item) });
        }}
      >
        <Chevron />
        <span>{head}</span>
        {isFolded && <span className="side-count">{under.get(head)}</span>}
      </button>
    );
    const key = group ? s.key : refOf(top);
    if (isFolded) return title ? <div key={key}>{title}</div> : null;

    const status = shownStatus(state, top.id);
    const got = downloads[top.paths[0]];
    const prep = got !== undefined ? { text: `Downloading ${Math.round(got * 100)}%`, pct: got } : prepOf(top, progress[top.id], ready(top.id), queue, busy);
    const stacked = group && versions.length > 1;
    const isOpen = stacked && (open[s.key] ?? current === s.key);
    const ask = group ? maybe.find((m) => m.b === s.key) : undefined;
    const askOf = ask && shots.find((x) => x.key === ask.a);
    const dropping = !!drag && drag.from !== s.key && drag.over === s.key;
    const from = group && drag && drag.from !== s.key ? shots.find((x) => x.key === drag.from) : undefined;
    const others = s.versions.length;
    const by = found(row);
    const isOn = group ? current === s.key : top === item;
    // Drag a file onto another one to stack them.
    const drops = {
      onDragOver: (e: DragEvent) => {
        if (!from) return;
        e.preventDefault();
        if (drag?.over !== s.key) setDrag({ from: from.key, over: s.key });
      },
      onDrop: (e: DragEvent) => {
        if (!from) return;
        e.preventDefault();
        stopDrag();
        stackUp(s, from);
      }
    };
    return (
      <div key={key}>
        {title}
        <div className={`shot-row ${stacked ? "is-stack" : ""} ${isOpen ? "is-open" : ""} ${dropping ? "is-drop" : ""}`} {...drops}>
          <button
            className={`shot ${isOn ? "is-on" : ""}`}
            draggable
            title={top.paths[0]}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "all";
              e.dataTransfer.setData("text/plain", s.name);
              setDrag({ from: s.key, over: null });
              onCarry([top]);
            }}
            onDragEnd={stopDrag}
            onClick={(e) => onPick(s, group ? undefined : top, e.currentTarget)}
            onContextMenu={(e) => menuOf(e, s, top)}
            data-testid="shot"
            data-shot={group ? s.name : top.name}
          >
            <Thumb src={poster(top)} />
            <span className="shot-text">
              <span className="file-name">
                {mentioned && versions.some(mentioned) ? (
                  <span className="at-mark" title="A new note mentions you" data-testid="mentioned">
                    @{" "}
                  </span>
                ) : (
                  versions.some(unread) && <span className="dot is-unread" title="New notes" />
                )}
                <Breakable name={group ? s.name : top.name} />
              </span>
              <span className="shot-meta">
                <span className={`dot status-${status}`} title={STATUS_NAMES[status]} />
                <span className="shot-meta-text">
                  {dropping ? (
                    "Drop to stack as versions"
                  ) : (
                    <>
                      {top.label}
                      <span className="faint"> · {stacked ? `${versions.length} versions` : !group && others > 1 ? `one of ${others} versions` : typeOf(top)}</span>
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
              <Chevron />
            </button>
          )}
        </div>
        {by && <FoundNote n={by} label={versions.length > 1 ? versions.find((v) => v.id === by.media)?.label : undefined} onOpen={onNote} />}
        {isOpen && (
          <VersionStack
            shot={s}
            versions={versions}
            current={current === s.key ? item : null}
            statusOf={(v) => shownStatus(state, v.id)}
            statusLabel={STATUS_NAMES}
            unread={unread}
            onPick={(v) => onPick(s, v, document.body)}
            onMenu={(e, v) => menuOf(e, s, v)}
            onCarry={onCarry}
            onTakeOut={(v) => onTakeOut(s, v)}
            onEdit={() => onVersions(s)}
          />
        )}
        {askOf && <MaybeAsk of={askOf} shot={s} onSame={stackUp} onDifferent={onDifferent} />}
      </div>
    );
  });
}
