import { Fragment, useMemo } from "react";
import type { MediaItem, Shot } from "../types";
import { everyFile, folderOf } from "../lib/stacks.js";

// The Files view: every file in the folder on a row of its own, nothing
// grouped, with a word on which shot's version it is.

interface Props {
  shots: Shot[];
  query: string;
  /** A review list's items; null: everything. */
  only: string[] | null;
  current: MediaItem | null;
  poster: (item: MediaItem) => string | null;
  onPick: (shot: Shot, item: MediaItem) => void;
}

/** A long name wraps after a "_", "-" or ".", not in the middle of a number. */
function Breakable({ name }: { name: string }) {
  return (name.match(/[^_.-]*[_.-]|[^_.-]+/g) ?? [name]).map((w, i) => (
    <Fragment key={i}>
      {w}
      <wbr />
    </Fragment>
  ));
}

export function FileList({ shots, query, only, current, poster, onPick }: Props) {
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return everyFile(shots).filter((r) => (!only || only.includes(r.item.id)) && (!q || r.path.toLowerCase().includes(q)));
  }, [shots, query, only]);
  if (!rows.length) return <div className="empty">{shots.length ? "Nothing matches." : "No movies or stills in this folder yet."}</div>;
  let lastDir: string | null = null;
  return (
    <>
      {rows.map(({ shot, item, path, copy }) => {
        const dir = folderOf(path);
        const header = dir !== lastDir ? dir : null;
        lastDir = dir;
        const img = poster(item);
        const n = shot.versions.length;
        return (
          <div key={path}>
            {header && <div className="dir-label">{header}</div>}
            <button className={`shot ${item === current && !copy ? "is-on" : ""}`} data-testid="file" title={path} onClick={() => onPick(shot, item)}>
              <span className="shot-thumb">{img ? <img src={img} alt="" draggable={false} /> : <span className="shot-thumb-empty" />}</span>
              <span className="shot-text">
                <span className="file-name">
                  <Breakable name={path.split("/").pop()!} />
                </span>
                <span className="shot-note">{copy ? `Same file as in ${folderOf(item.paths[0]) || "the top folder"}` : n > 1 ? `${item.label} of ${shot.name}` : "No other versions"}</span>
              </span>
            </button>
          </div>
        );
      })}
    </>
  );
}
