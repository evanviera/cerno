import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MediaItem, Shot } from "../types";
import type { Status } from "../lib/events";
import type { ShownStatus, StatusMark } from "../lib/state";
import type { CompareMode } from "./Viewer";
import { STATUS_LABEL } from "./ShotList.js";
import { ShotName } from "./ShotListParts.js";
import { hint } from "../lib/keymap.js";

export function Menu({ label, children, className, testId, title }: { label: ReactNode; /** For a label that's only an icon. */ title?: string; children: (close: () => void) => ReactNode; className?: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", off);
    return () => window.removeEventListener("mousedown", off);
  }, [open]);
  return (
    <div className={`menu-wrap ${className ?? ""}`} ref={ref}>
      <button className={`btn ${open ? "is-on" : ""}`} data-testid={testId} title={title} aria-label={title} onClick={() => setOpen((v) => !v)}>
        {label}
      </button>
      {open && <div className="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

interface Props {
  shot: Shot;
  item: MediaItem;
  status: ShownStatus;
  mark: StatusMark | undefined;
  compare: CompareMode | null;
  compareWith: string | null;
  onVersion: (item: MediaItem) => void;
  /** Correct what counts as a version (not in a client link). */
  onEditVersions?: () => void;
  onStatus: (s: Status) => void;
  onCompare: (mode: CompareMode | null, other?: string) => void;
  /** Every shot, to compare with any item in the folder. */
  allShots: Shot[];
  ready: (id: string) => boolean;
  actions: ReactNode;
}

export function TopBar({ shot, item, status, mark, compare, compareWith, onVersion, onEditVersions, onStatus, onCompare, allShots, ready, actions }: Props) {
  const others = shot.versions.filter((v) => v.id && v.id !== item.id);
  // Other shots' items that play, newest version first.
  const elsewhere = allShots
    .filter((s) => s.key !== shot.key)
    .flatMap((s) =>
      [...s.versions]
        .reverse()
        .filter((v) => v.id && ready(v.id))
        .map((v) => ({ shot: s, item: v }))
    );
  const fallback = others[others.length - 1]?.id ?? elsewhere[0]?.item.id;
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Only the versions scroll: scrollIntoView would move a phone's whole page too.
    const box = tabs.current;
    const on = box?.querySelector<HTMLElement>(".version.is-on");
    if (!box || !on) return;
    const b = box.getBoundingClientRect();
    const v = on.getBoundingClientRect();
    if (v.left < b.left) box.scrollLeft -= b.left - v.left;
    else if (v.right > b.right) box.scrollLeft += v.right - b.right;
  }, [item]);
  return (
    <header className="top-bar">
      <div className="top-title">
        <div className="top-names">
          <span className="top-shot" data-testid="shot-title">
            <ShotName shot={shot} />
          </span>
          <div className="versions" ref={tabs} role="tablist" aria-label="Versions">
            {shot.versions.map((v) => (
              <button
                key={v.id || v.paths[0] || v.name}
                role="tab"
                aria-selected={v === item}
                className={`version ${v === item ? "is-on" : ""} ${v.id === compareWith ? "is-compare" : ""}`}
                data-testid="version"
                onClick={() => onVersion(v)}
                onContextMenu={(e) => onEditVersions && (e.preventDefault(), onEditVersions())}
                title={v.name}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
        {/* The open file by its own name, as it is in the folder. */}
        {item.paths[0] && (
          <span className="top-file" data-testid="file-name" title={item.paths[0]}>
            {item.name}
          </span>
        )}
      </div>
      <div className="top-actions">
        <Menu
          testId="status"
          label={
            <>
              <span className={`dot status-${status}`} /> {STATUS_LABEL[status]}
            </>
          }
        >
          {(close) => (
            <>
              {(["review", "changes", "approved"] as Status[]).map((s) => (
                <button
                  key={s}
                  className={`menu-item ${s === status ? "is-on" : ""}`}
                  onClick={() => {
                    onStatus(s);
                    close();
                  }}
                >
                  <span className={`dot status-${s}`} /> {STATUS_LABEL[s]}
                  {s === "approved" && <kbd>{hint("approve")}</kbd>}
                </button>
              ))}
              {mark && (
                <div className="menu-note">
                  {STATUS_LABEL[mark.value]} by {mark.name}, {new Date(mark.at).toLocaleDateString([], { month: "short", day: "numeric" })}
                </div>
              )}
            </>
          )}
        </Menu>
        <Menu testId="compare" label={compare ? `Comparing` : "Compare"} className={compare ? "is-active" : ""}>
          {(close) => (
            <>
              {fallback &&
                (["wipe", "side", "onion", "diff"] as CompareMode[]).map((m) => (
                  <button
                    key={m}
                    className={`menu-item ${compare === m ? "is-on" : ""}`}
                    onClick={() => {
                      onCompare(m, compareWith ?? fallback);
                      close();
                    }}
                  >
                    {{ wipe: "Wipe", side: "Side by side", onion: "Onion skin", diff: "Difference" }[m]}
                  </button>
                ))}
              {fallback && <div className="menu-sep" />}
              {others.length > 0 && <div className="menu-note">Versions of {shot.name}</div>}
              {others.map((v) => (
                <button
                  key={v.id}
                  className={`menu-item ${compareWith === v.id ? "is-on" : ""}`}
                  onClick={() => {
                    onCompare(compare ?? "wipe", v.id);
                    close();
                  }}
                >
                  With {v.label}
                </button>
              ))}
              {elsewhere.length > 0 && <div className="menu-note">Another file</div>}
              {elsewhere.length > 0 && (
                <div className="menu-scroll" data-testid="compare-elsewhere">
                  {elsewhere.map(({ shot: s, item: v }) => (
                    <button
                      key={v.id}
                      className={`menu-item ${compareWith === v.id ? "is-on" : ""}`}
                      onClick={() => {
                        onCompare(compare ?? "side", v.id);
                        close();
                      }}
                    >
                      {s.name} <span className="faint">{v.label}</span>
                    </button>
                  ))}
                </div>
              )}
              {compare && (
                <>
                  <div className="menu-sep" />
                  <button
                    className="menu-item"
                    onClick={() => {
                      onCompare(null);
                      close();
                    }}
                  >
                    Stop comparing <kbd>{hint("compare")}</kbd>
                  </button>
                </>
              )}
            </>
          )}
        </Menu>
        {actions}
      </div>
    </header>
  );
}
