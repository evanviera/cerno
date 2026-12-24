import { useEffect, useRef, useState } from "react";
import { openedWhen, placeOf, type FolderProject, type RecentProject } from "../lib/folders.js";

interface Props {
  recent: RecentProject[];
  title: string;
  /** The project that's open now, by its folder. */
  current?: string | null;
  /** What's at each path now: its project, or null when the folder isn't here. */
  look(paths: string[]): Promise<(FolderProject | null)[]>;
  onOpen(path: string): void;
  /** Point at a folder that moved. */
  onLocate(r: RecentProject): void;
  onRemove(path: string): void;
  onReveal(path: string): void;
  /** Rename for everyone who shares the folder. The folder keeps its own name. */
  onRename(path: string, name: string): Promise<void>;
}

const FILES = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "Show in Finder" : "Show folder";

/** Projects opened on this computer, by name, with a short location. The same
 *  in the Limn, Locus and Cerno repos; the pattern is in forme-brand's README. */
export function RecentList({ recent, title, current, look, onOpen, onLocate, onRemove, onReveal, onRename }: Props) {
  const [now, setNow] = useState<Record<string, FolderProject | null>>({});
  const [menu, setMenu] = useState<{ x: number; y: number; r: RecentProject } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const lookRef = useRef(look);
  lookRef.current = look;

  // Names and missing folders catch up in the background: a cloud drive can be slow to answer.
  const paths = recent.map((r) => r.path).join("\n");
  useEffect(() => {
    let dead = false;
    const list = paths ? paths.split("\n") : [];
    if (list.length) {
      void lookRef.current(list).then(
        (found) => !dead && setNow(Object.fromEntries(list.map((p, i) => [p, found[i] ?? null]))),
        () => {}
      );
    }
    return () => {
      dead = true;
    };
  }, [paths]);

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector("button")?.focus();
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menuRef.current?.contains(e.target as Node)) {
        e.stopPropagation();
        setMenu(null);
      }
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [menu]);

  if (!recent.length) return null;

  const rename = async (r: RecentProject, value: string) => {
    setRenaming(null);
    const name = value.trim();
    const was = now[r.path];
    if (!name || name === (was?.name ?? r.name)) return;
    setError(null);
    try {
      await onRename(r.path, name);
      setNow((n) => ({ ...n, [r.path]: { ...(was ?? { path: r.path, id: r.id ?? "", by: "" }), name } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const act = (run: () => void) => () => {
    setMenu(null);
    run();
  };

  return (
    <section className="recent-projects" aria-label={title}>
      <h2>{title}</h2>
      <ul>
        {recent.map((r) => {
          const missing = now[r.path] === null;
          const name = now[r.path]?.name ?? r.name;
          if (renaming === r.path) {
            return (
              <li key={r.path} className="recent-project">
                <input
                  className="folder-input"
                  aria-label={`New name for ${name}`}
                  autoFocus
                  defaultValue={name}
                  maxLength={120}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => void rename(r, e.currentTarget.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      // Leaving the field saves, so put the old name back first.
                      e.currentTarget.value = name;
                      e.currentTarget.blur();
                    }
                  }}
                />
                <span className="recent-place recent-hint">Everyone who shares the folder sees the new name. The folder itself keeps its name.</span>
              </li>
            );
          }
          return (
            <li key={r.path} className={`recent-row ${r.path === current ? "is-current" : ""}`}>
              <button
                type="button"
                className={`recent-project ${missing ? "is-missing" : ""}`}
                title={r.path}
                aria-current={r.path === current || undefined}
                data-testid="recent-project"
                onClick={() => (missing ? onLocate(r) : onOpen(r.path))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const box = e.currentTarget.getBoundingClientRect();
                  // From the keyboard there's no pointer position.
                  setMenu({ x: Math.min(e.clientX || box.left + 16, window.innerWidth - 220), y: Math.min(e.clientY || box.bottom, window.innerHeight - 130), r });
                }}
              >
                <span className="recent-project-name">{name}</span>
                <span className="recent-when">{missing ? "Locate…" : r.path === current ? "Open now" : openedWhen(r.at)}</span>
                <span className="recent-place">{missing ? "Can't find this folder" : placeOf(r.path)}</span>
              </button>
              {!missing && (
                <button type="button" className="recent-rename" title="Rename" aria-label={`Rename ${name}`} data-testid="recent-rename" onClick={() => setRenaming(r.path)}>
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <path d="M10.8 2.8l2.4 2.4L5.6 12.8l-3.1.7.7-3.1z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="folder-error" role="alert">{error}</p>}
      {menu && (
        <div ref={menuRef} className="recent-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          {now[menu.r.path] !== null && (
            <button type="button" role="menuitem" onClick={act(() => setRenaming(menu.r.path))}>
              Rename…
            </button>
          )}
          {now[menu.r.path] !== null && (
            <button type="button" role="menuitem" onClick={act(() => onReveal(menu.r.path))}>
              {FILES}
            </button>
          )}
          <button type="button" role="menuitem" onClick={act(() => onRemove(menu.r.path))}>
            Remove from list
          </button>
        </div>
      )}
    </section>
  );
}
