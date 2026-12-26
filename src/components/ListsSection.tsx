import { useEffect, useRef, useState } from "react";
import type { MediaItem } from "../types";
import type { ReviewList } from "../lib/state";
import { Pencil, Plus } from "./Icons.js";
import { pointOf, Popover, type Point } from "./Popover.js";
import type { Lists } from "./useLists";

// "All files" and the review lists under it. A list is renamed in place (the
// pencil, a double-click or the menu), and files can be dropped on it.

/** A list's name being typed: Enter or leaving saves it, Esc doesn't. */
function NameField({ name, onDone }: { name: string; onDone: (name: string) => void }) {
  const over = useRef(false);
  const done = (value: string) => {
    if (over.current) return;
    over.current = true;
    onDone(value);
  };
  return (
    <input
      className="side-name"
      aria-label="List name"
      data-testid="list-name"
      autoFocus
      placeholder="Friday dailies"
      defaultValue={name}
      maxLength={120}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => done(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") done(e.currentTarget.value);
        if (e.key === "Escape") done("");
      }}
    />
  );
}

export function ListsSection({ lists, files, carrying, onDrop }: { lists: Lists; files: number; carrying: MediaItem[] | null; onDrop: () => void }) {
  const { act, all, open, naming } = lists;
  const [menu, setMenu] = useState<{ at: Point; list: ReviewList } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const rows = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A block body: some browsers return a promise from scrollIntoView.
    rows.current?.querySelector(".is-on, .side-name")?.scrollIntoView({ block: "nearest" });
  }, [open?.list.id, naming]);
  useEffect(() => {
    if (!carrying) setOver(null);
  }, [carrying]);
  const run = (f: () => void) => () => (setMenu(null), f());
  return (
    <div className="side-section" data-testid="lists">
      <button className={`side-row ${!open ? "is-on" : ""}`} data-testid="all-files" onClick={() => act.open(null)}>
        All files <span className="side-count">{files}</span>
      </button>
      <div className="side-label">
        Review lists
        <button className="icon-btn" title="New review list" aria-label="New review list" data-testid="new-list" onClick={() => act.startNew()}>
          <Plus />
        </button>
      </div>
      <div className="side-lists" ref={rows}>
        {all.map((l) =>
          naming?.id === l.id ? (
            <NameField key={l.id} name={l.name} onDone={act.nameIt} />
          ) : (
            <div
              key={l.id}
              className={`side-list ${open?.list.id === l.id ? "is-on" : ""} ${over === l.id ? "is-drop" : ""}`}
              data-testid="list-row"
              onContextMenu={(e) => (e.preventDefault(), setMenu({ at: pointOf(e), list: l }))}
              onDragOver={(e) => {
                if (!carrying) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
                if (over !== l.id) setOver(l.id);
              }}
              onDragLeave={() => setOver((o) => (o === l.id ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                if (carrying) act.add(l, carrying);
                onDrop();
              }}
            >
              <button className="side-row" title={l.name} aria-current={open?.list.id === l.id || undefined} onClick={() => act.open(l.id)} onDoubleClick={() => act.startRename(l.id)}>
                <span className="side-text">{l.name}</span>
                <span className="side-count">{l.items.length}</span>
              </button>
              <button className="side-rename" title={`Rename ${l.name}`} aria-label={`Rename ${l.name}`} data-testid="rename-list" onClick={() => act.startRename(l.id)}>
                <Pencil />
              </button>
            </div>
          )
        )}
        {naming?.id === null && <NameField name="" onDone={act.nameIt} />}
      </div>
      {!all.length && !naming && <p className="side-hint">Collect files for a meeting or a client, in the order you want to watch them.</p>}
      {menu && (
        <Popover at={menu.at} label={menu.list.name} testId="list-menu" onClose={() => setMenu(null)}>
          <button className="menu-item" onClick={run(() => act.startRename(menu.list.id))}>
            Rename…
          </button>
          <button className="menu-item" onClick={run(() => act.duplicate(menu.list))}>
            Duplicate
          </button>
          <div className="menu-sep" />
          <button className="menu-item" onClick={run(() => act.remove(menu.list))}>
            Delete list
          </button>
        </Popover>
      )}
    </div>
  );
}
