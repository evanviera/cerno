import { COMMANDS, keyLabel } from "../lib/keymap.js";
import { Dialog } from "./Dialog.js";

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const groups = [...new Set(COMMANDS.map((c) => c.group))];
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} wide>
      <div className="shortcuts">
        {groups.map((g) => (
          <section key={g}>
            <h3>{g}</h3>
            {COMMANDS.filter((c) => c.group === g).map((c) => (
              <div key={c.id} className="shortcut">
                <span>{c.label}</span>
                <span>
                  {c.keys.map((k) => (
                    <kbd key={k}>{keyLabel(k)}</kbd>
                  ))}
                </span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
