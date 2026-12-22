import { useEffect, useState, useSyncExternalStore } from "react";
import type { Command } from "../lib/keymap";
import { anyChanged, COMMANDS, comboOf, isChanged, keyLabel, keysFor, keysVersion, labelOf, onKeysChanged, resetKeys, setKeys, takenBy } from "../lib/keymap.js";
import { Dialog } from "./Dialog.js";

// Every command and its keys, and where to change them: click a key, then
// press the new one; + adds another. Changes stay on this computer.

/** Re-render when someone changes a key (hints in tooltips and menus). */
export function useKeymap(): number {
  return useSyncExternalStore(onKeysChanged, keysVersion);
}

/** The key being changed: one of a command's keys, or a new one. */
interface Target {
  id: Command;
  replace: string | null;
}

export function Shortcuts({ onClose, hide = [] }: { onClose: () => void; hide?: Command[] }) {
  useKeymap();
  const [target, setTarget] = useState<Target | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  // While a key is being recorded, presses go nowhere else (Esc cancels).
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") {
        setTarget(null);
        return;
      }
      const combo = comboOf(e);
      if (!combo) return;
      const taken = takenBy(combo);
      if (taken) {
        setSaid(`${keyLabel(combo)} always ${taken}. Try another key.`);
        return;
      }
      const old = keysFor(target.id);
      const lost = setKeys(target.id, target.replace ? old.map((k) => (k === target.replace ? combo : k)) : [...old, combo]);
      setSaid(lost.length ? `${keyLabel(combo)} was the key for "${lost.map(labelOf).join('", "')}". It's "${labelOf(target.id)}" now.` : null);
      setTarget(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [target]);

  const record = (t: Target) => {
    setSaid(null);
    setTarget(t);
  };
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = COMMANDS.filter((c) => !hide.includes(c.id) && words.every((w) => `${c.label} ${c.group} ${keysFor(c.id).map((k) => keyLabel(k)).join(" ")}`.toLowerCase().includes(w)));
  const groups = [...new Set(shown.map((c) => c.group))];

  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} wide testId="shortcuts">
      <div className="shortcuts-bar">
        <input className="field" type="search" placeholder="Filter" aria-label="Filter shortcuts" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {anyChanged() && (
          <button className="btn" data-testid="reset-keys" onClick={() => (resetKeys(), setTarget(null), setSaid(null))}>
            Reset all
          </button>
        )}
      </div>
      <p className="muted small" role="status" data-testid="keys-note">
        {target ? "Press the new key, or Esc to leave it as it was." : (said ?? "Click a key to change it.")}
      </p>
      <div className="shortcuts">
        {groups.map((g) => (
          <section key={g}>
            <h3>{g}</h3>
            {shown
              .filter((c) => c.group === g)
              .map((c) => {
                const mine = target?.id === c.id ? target : null;
                return (
                  <div key={c.id} className="shortcut" data-command={c.id}>
                    <span>{c.label}</span>
                    <span className="shortcut-keys">
                      {isChanged(c.id) && !mine && (
                        <button className="link" title="Back to the default key" onClick={() => (resetKeys(c.id), setSaid(null))}>
                          Reset
                        </button>
                      )}
                      {mine?.replace && (
                        <button
                          className="link"
                          onClick={() => {
                            setKeys(c.id, keysFor(c.id).filter((k) => k !== mine.replace));
                            setTarget(null);
                          }}
                        >
                          Remove
                        </button>
                      )}
                      {keysFor(c.id).map((k) =>
                        c.fixed ? (
                          <kbd key={k}>{keyLabel(k)}</kbd>
                        ) : (
                          <button key={k} className={`key ${mine?.replace === k ? "is-recording" : ""}`} title="Change this key" onClick={() => record({ id: c.id, replace: k })}>
                            {mine?.replace === k ? "Press a key" : keyLabel(k)}
                          </button>
                        )
                      )}
                      {!c.fixed && (
                        <button className={`key is-add ${mine && !mine.replace ? "is-recording" : ""}`} title="Add a key" aria-label={`Add a key for ${c.label}`} onClick={() => record({ id: c.id, replace: null })}>
                          {mine && !mine.replace ? "Press a key" : "+"}
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
          </section>
        ))}
        {!shown.length && <p className="muted">Nothing matches "{filter}".</p>}
      </div>
    </Dialog>
  );
}
