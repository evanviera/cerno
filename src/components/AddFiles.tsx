import { useMemo, useRef, useState } from "react";
import type { MediaItem, Shot } from "../types";
import { openCount, statusOf, type ReviewList, type ReviewState } from "../lib/state.js";
import { folderOfRow, NO_FILTER, rowsOf, type Filter, type Row } from "../lib/browse.js";
import { refOf } from "../lib/lists.js";
import { everyFile } from "../lib/stacks.js";
import { Dialog } from "./Dialog.js";
import { FilterBar } from "./FilterBar.js";
import { Thumb } from "./ShotListParts.js";

// "Add files" to a review list: tick files, or a whole folder at once. Each
// row is the latest version; older ones are a click away under "Versions".

interface Props {
  list: ReviewList;
  shots: Shot[];
  state: ReviewState;
  ready: (id: string) => boolean;
  poster: (item: MediaItem) => string | null;
  has: (item: MediaItem) => boolean;
  onAdd: (items: MediaItem[]) => void;
  onClose: () => void;
}

const NEVER = () => false;

export function AddFiles({ list, shots, state, ready, poster, has, onAdd, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [group, setGroup] = useState(true);
  /** By lib/lists refOf: a look at the folder meanwhile makes new objects. */
  const [ticked, setTicked] = useState<string[]>([]);
  /** The last row clicked: Shift-click ticks everything up to it. */
  const last = useRef<string | null>(null);
  const folders = useMemo(() => {
    const facts = { ready, status: (v: MediaItem) => statusOf(state, v.id), open: (v: MediaItem) => openCount(state, v.id) > 0, unread: NEVER };
    const out = new Map<string, Row[]>();
    for (const r of rowsOf(shots, { query, filter, group, order: "folder" }, facts)) {
      const dir = folderOfRow(r, group);
      out.set(dir, [...(out.get(dir) ?? []), r]);
    }
    return [...out];
  }, [shots, state, ready, query, filter, group]);
  const order = folders.flatMap(([, rows]) => rows.map((r) => r.item));
  const free = (items: MediaItem[]) => items.filter((v) => !has(v));
  const tick = (items: MediaItem[], on: boolean) => {
    const refs = free(items).map(refOf);
    setTicked((t) => [...t.filter((r) => !refs.includes(r)), ...(on ? refs : [])]);
  };
  const click = (v: MediaItem, shift: boolean) => {
    const on = !ticked.includes(refOf(v));
    const from = shift ? order.findIndex((x) => refOf(x) === last.current) : -1;
    const to = order.indexOf(v);
    tick(from < 0 ? [v] : order.slice(Math.min(from, to), Math.max(from, to) + 1), on);
    last.current = refOf(v);
  };
  // Added in the folder's order, whatever order they were ticked in.
  const add = () => onAdd(everyFile(shots).flatMap((r) => (!r.copy && ticked.includes(refOf(r.item)) ? [r.item] : [])));
  return (
    <Dialog title={`Add files to ${list.name}`} onClose={onClose} wide testId="add-files">
      <FilterBar query={query} onQuery={setQuery} filter={filter} onFilter={setFilter} group={group} onGroup={setGroup} autoFocus />
      <div className="add-rows">
        {!folders.length && <div className="empty">Nothing matches.</div>}
        {folders.map(([dir, rows]) => {
          const items = free(rows.map((r) => r.item));
          const on = items.filter((v) => ticked.includes(refOf(v))).length;
          return (
            <section key={dir}>
              <label className="add-folder">
                <input
                  type="checkbox"
                  data-testid="add-folder"
                  disabled={!items.length}
                  checked={items.length > 0 && on === items.length}
                  ref={(el) => {
                    if (el) el.indeterminate = on > 0 && on < items.length;
                  }}
                  onChange={() => tick(items, on < items.length)}
                />
                <span className="add-name">{dir || "Top of the folder"}</span>
              </label>
              {rows.map(({ shot, item, versions }) => {
                const there = has(item);
                return (
                  <label key={refOf(item)} className={`add-row ${there ? "is-there" : ""}`} data-testid="add-row" title={item.paths[0]}>
                    <input
                      type="checkbox"
                      disabled={there}
                      checked={there || ticked.includes(refOf(item))}
                      // Read here, not in onChange: only a click says whether Shift was down.
                      onClick={(e) => click(item, e.shiftKey)}
                      onChange={() => {}}
                    />
                    <Thumb src={poster(item)} />
                    <span className="add-text">
                      <span className="add-name">{item.name}</span>
                      <span className="shot-note">
                        {there ? "Already in the list" : versions.length > 1 ? `${item.label}, the latest of ${versions.length} versions` : shot.versions.length > 1 ? `${item.label} of ${shot.name}` : item.label}
                      </span>
                    </span>
                  </label>
                );
              })}
            </section>
          );
        })}
      </div>
      <div className="dialog-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn is-primary" data-testid="add-ticked" disabled={!ticked.length} onClick={add}>
          {ticked.length ? `Add ${ticked.length} ${ticked.length === 1 ? "file" : "files"}` : "Add files"}
        </button>
      </div>
    </Dialog>
  );
}
