import { useState, type MouseEvent } from "react";
import type { MediaItem, Shot } from "../types";
import type { ShownStatus } from "../lib/state";
import { folderOf, shortNames } from "../lib/stacks.js";

// A shot opened in the list: the files that are its versions, newest first,
// each by its own name. What's stacked is always in plain sight.

/** Longer stacks fold their oldest versions away. */
const SHOWN = 8;

interface Props {
  shot: Shot;
  /** Oldest first. */
  versions: MediaItem[];
  current: MediaItem | null;
  statusOf: (item: MediaItem) => ShownStatus;
  statusLabel: Record<ShownStatus, string>;
  unread: (item: MediaItem) => boolean;
  onPick: (item: MediaItem) => void;
  /** Right-click. */
  onMenu: (e: MouseEvent<HTMLElement>, item: MediaItem) => void;
  /** Dragged, to drop on a review list. */
  onCarry: (items: MediaItem[] | null) => void;
  onTakeOut: (item: MediaItem) => void;
  onEdit: () => void;
}

export function VersionStack({ shot, versions, current, statusOf, statusLabel, unread, onPick, onMenu, onCarry, onTakeOut, onEdit }: Props) {
  const [all, setAll] = useState(false);
  const names = shortNames(versions.map((v) => v.name));
  const rows = versions.map((item, i) => ({ item, name: names[i], newest: i === versions.length - 1 })).reverse();
  const at = rows.findIndex((r) => r.item === current);
  const shown = all || at >= SHOWN ? rows : rows.slice(0, SHOWN);
  return (
    <div className="stack" data-testid="stack" data-stack={shot.name}>
      {shown.map(({ item, name, newest }) => {
        const folder = folderOf(item.paths[0]);
        const copies = item.copies?.length ?? 0;
        const status = item.id ? statusOf(item) : "none";
        const where = [folder !== shot.dir ? folder || "Top of the folder" : "", copies ? `${copies} more ${copies === 1 ? "copy" : "copies"}` : ""].filter(Boolean).join(" · ");
        return (
          <div key={item.id || item.paths[0]} className={`stack-row ${item === current ? "is-on" : ""}`} data-testid="stack-row">
            <button
              className="stack-pick"
              title={[item.paths[0], ...(item.copies ?? [])].join("\n")}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "copy";
                e.dataTransfer.setData("text/plain", item.name);
                onCarry([item]);
              }}
              onDragEnd={() => onCarry(null)}
              onClick={() => onPick(item)}
              onContextMenu={(e) => onMenu(e, item)}
            >
              <span className="stack-line">
                <span className={`dot status-${status}`} title={statusLabel[status]} />
                <span className="stack-label">{item.label}</span>
                {newest && <span className="faint">Latest</span>}
                {unread(item) && <span className="dot is-unread" title="New notes" />}
              </span>
              <span className="stack-name">{name}</span>
              {where && <span className="stack-where">{where}</span>}
            </button>
            <button
              className="stack-out"
              disabled={!item.id}
              data-testid="take-out"
              title={item.id ? "Not a version of this file: list it on its own" : "This file is online only, so it can't be taken out yet"}
              onClick={() => onTakeOut(item)}
            >
              Take out
            </button>
          </div>
        );
      })}
      <div className="stack-foot">
        {shown.length < rows.length && (
          <button className="link" onClick={() => setAll(true)}>
            {rows.length - shown.length} older
          </button>
        )}
        <button className="link" data-testid="edit-versions" title="Combine, take out or renumber versions" onClick={onEdit}>
          Edit versions
        </button>
      </div>
    </div>
  );
}
