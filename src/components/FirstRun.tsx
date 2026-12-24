import { useState } from "react";
import { Projects, type ProjectsProps } from "./Projects.js";

interface Props extends ProjectsProps {
  name: string;
  /** Why the last project didn't open. */
  problem: string | null;
  onName: (name: string) => void;
}

/** Your name (so notes say who wrote them), then the folder of shots to review. */
export function FirstRun({ name, problem, onName, ...projects }: Props) {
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
            {problem && <p className="folder-error" role="alert">{problem}</p>}
            <Projects {...projects} />
            <p className="muted small">Joining a team? Ask which folder they review in on Google Drive or Dropbox, or open a Cerno link from a teammate: it says where to look.</p>
          </>
        )}
      </div>
    </div>
  );
}
