import { useState } from "react";

interface Props {
  name: string;
  recent: { path: string; name: string }[];
  onName: (name: string) => void;
  onPick: () => void;
  onOpen: (path: string) => void;
}

/** Your name (so notes say who wrote them), then the folder of shots to review. */
export function FirstRun({ name, recent, onName, onPick, onOpen }: Props) {
  const [draft, setDraft] = useState(name);
  return (
    <div className="first-run">
      <div className="first-card">
        <h1>Cerno</h1>
        <p className="muted">Review shots and versions together. Point Cerno at a shared folder of movies, stills or image sequences. Your files stay where they are.</p>
        {!name ? (
          <>
            <label className="field-label">Your name, as teammates will see it on notes</label>
            <input className="field" autoFocus value={draft} data-testid="your-name" placeholder="Your name" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && draft.trim() && onName(draft.trim())} />
            <div className="first-actions">
              <button className="btn is-primary" disabled={!draft.trim()} onClick={() => onName(draft.trim())}>
                Continue
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="first-actions">
              <button className="btn is-primary" data-testid="open-folder" onClick={onPick}>
                Open a review folder…
              </button>
            </div>
            {recent.length > 0 && (
              <div className="recent">
                <div className="field-label">Recent</div>
                {recent.map((r) => (
                  <button key={r.path} className="pick-row" onClick={() => onOpen(r.path)}>
                    <span>{r.name}</span>
                    <span className="faint">{r.path}</span>
                  </button>
                ))}
              </div>
            )}
            <p className="muted small">A good review folder is the one your team already shares on Google Drive or Dropbox. Cerno adds a small cerno-data folder inside it for notes and review copies.</p>
          </>
        )}
      </div>
    </div>
  );
}
