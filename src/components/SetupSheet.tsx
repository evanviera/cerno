import { useEffect, useRef, useState } from "react";
import type { FolderCheck, FolderProject, FolderWords } from "../lib/folders";

interface Props {
  check: FolderCheck;
  words: FolderWords;
  /** The app's class for its one blue button. */
  primary: string;
  /** Open a project found nearby. */
  onOpen(path: string): void;
  /** Set this folder up. Rejects with what went wrong. */
  onSetUp(name: string): Promise<void>;
  onPick(): void;
  /** Look at the same folder again (it was still syncing). */
  onRetry(): void;
  onClose(): void;
}

/** Shown before an app writes anything into a folder it hasn't been used in.
 *  Offers the real project when it's right above or below. The same in the
 *  Limn, Locus and Cerno repos; the pattern is in forme-brand's README. */
export function SetupSheet({ check, words, primary, onOpen, onSetUp, onPick, onRetry, onClose }: Props) {
  const { project, inside, below, others, state } = check;
  const { app, noun } = words;
  const [anyway, setAnyway] = useState(false);
  const [name, setName] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const step = anyway ? "name" : inside ? "inside" : state === "syncing" ? "syncing" : "name";

  useEffect(() => {
    const field = formRef.current?.querySelector<HTMLElement>("input") ?? formRef.current?.querySelector<HTMLElement>("[data-first]");
    field?.focus();
    if (field instanceof HTMLInputElement) field.select();
  }, [step]);

  // Keep keys in the sheet: Escape closes it, Tab goes around, shortcuts wait.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      }
      if (e.key !== "Tab") return;
      const stops = [...(formRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input") ?? [])];
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : -1) : at < 0 || at === stops.length - 1 ? 0 : -1;
      if (next >= 0) {
        e.preventDefault();
        stops[next]?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const setUp = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSetUp(name.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const title =
    step === "inside" ? `This folder is part of a ${app} ${noun}`
    : step === "syncing" ? `This ${app} ${noun} is still syncing`
    : `This folder isn't a ${app} ${noun} yet`;

  return (
    <div className="folder-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        ref={formRef}
        className="folder-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="setup-sheet"
        onSubmit={(e) => {
          e.preventDefault();
          if (step === "name") void setUp();
        }}
      >
        <h2>{title}</h2>
        {step === "inside" && inside && (
          <>
            <p>
              <b>{project.name}</b> is inside the {noun} <b>{inside.name}</b>. Open the whole {noun} to see what your team sees, or start a separate one just for this folder.
            </p>
            <div className="folder-actions">
              <button type="button" className="btn" onClick={() => setAnyway(true)}>
                New {noun} here
              </button>
              <button type="button" className={primary} data-first data-testid="open-whole" onClick={() => onOpen(inside.path)}>
                Open the whole {noun}
              </button>
            </div>
          </>
        )}
        {step === "syncing" && (
          <>
            <p>
              <b>{project.name}</b> has been used in {app}, but its files aren't all on this computer yet. Give your cloud drive a moment, then check again.
            </p>
            <div className="folder-actions">
              <button type="button" className="btn" onClick={() => setAnyway(true)}>
                Set up as new
              </button>
              <button type="button" className={primary} data-first onClick={onRetry}>
                Check again
              </button>
            </div>
          </>
        )}
        {step === "name" && (
          <>
            <p>
              <b>{project.name}</b> hasn't been set up for {app}. {words.adds}
            </p>
            {others.length > 0 && (
              <p>
                {others.map((o) => o.app).join(" and ")} already {others.length > 1 ? "use" : "uses"} this folder. That's fine; they won't get in each other's way.
              </p>
            )}
            {below.length > 0 && (
              <div className="folder-found">
                <span className="folder-label">Were you looking for {below.length > 1 ? "one of these" : "this"}?</span>
                {below.map((p) => (
                  <Found key={p.path} project={p} words={words} onOpen={onOpen} />
                ))}
              </div>
            )}
            <label className="folder-label" htmlFor="folder-name">
              Name, as your team will see it
            </label>
            <input id="folder-name" className="folder-input" value={name} maxLength={120} spellCheck={false} data-testid="folder-name" onChange={(e) => setName(e.target.value)} />
            {error && <p className="folder-error" role="alert">{error}</p>}
            <div className="folder-actions">
              <button type="button" className="btn" onClick={onPick}>
                Choose another folder…
              </button>
              <button type="submit" className={primary} disabled={!name.trim() || busy} data-testid="set-up">
                Set up for {app}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

function Found({ project, words, onOpen }: { project: FolderProject; words: FolderWords; onOpen(path: string): void }) {
  return (
    <div className="folder-found-row">
      <span className="folder-found-text">
        <b>{project.name}</b>
        <span>
          A {words.app} {words.noun} inside this folder{project.by && `, set up by ${project.by}`}
        </span>
      </span>
      <button type="button" className="btn" data-testid="open-found" onClick={() => onOpen(project.path)}>
        Open
      </button>
    </div>
  );
}
