import { useState } from "react";
import { Dialog } from "./Dialog.js";

/** Name a new review list: an ordered set of versions for a meeting or a client send. */
export function ListDialog({ onClose, onSave }: { onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <Dialog title="New review list" onClose={onClose}>
      <p className="muted">A list of versions to go through together or send to a client. The version you're on is added first.</p>
      <input
        className="field"
        autoFocus
        placeholder="Friday dailies"
        value={name}
        data-testid="list-name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && name.trim() && onSave(name.trim())}
      />
      <div className="dialog-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn is-primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>
          Make list
        </button>
      </div>
    </Dialog>
  );
}
