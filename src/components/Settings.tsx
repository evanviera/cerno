import { useState } from "react";
import type { AppConfig } from "../types";
import { THEMES, type Prefs } from "../lib/prefs.js";
import { withHint } from "../lib/keymap.js";
import { Dialog } from "./Dialog.js";
import { GHOSTS, HOLDS } from "./ViewControls.js";

interface Props {
  config: AppConfig;
  prefs: Prefs;
  onConfig: (c: AppConfig) => void;
  onPrefs: (p: Partial<Prefs>) => void;
  onClose: () => void;
}

export function Settings({ config, prefs, onConfig, onPrefs, onClose }: Props) {
  const [name, setName] = useState(config.name);
  return (
    <Dialog title="Settings" onClose={onClose}>
      <div className="settings">
        <label className="field-label">Your name</label>
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && onConfig({ ...config, name: name.trim() })} />

        <label className="field-label">Theme</label>
        <div className="seg is-wide">
          {THEMES.map((t) => (
            <button key={t.id} className={prefs.theme === t.id ? "is-on" : ""} onClick={() => onPrefs({ theme: t.id })}>
              {t.name}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={prefs.quiet} onChange={(e) => onPrefs({ quiet: e.target.checked })} /> Quiet mode (greys only)
        </label>

        <label className="field-label">Notes and drawings</label>
        <label className="check">
          Keep a drawing up
          <select value={prefs.hold} onChange={(e) => onPrefs({ hold: Number(e.target.value) })}>
            {HOLDS.map((h) => (
              <option key={h.hold} value={h.hold}>
                {h.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          Ghosts of nearby drawings, while you draw
          <select value={prefs.ghost ? prefs.ghostCount : 0} onChange={(e) => onPrefs(Number(e.target.value) ? { ghost: true, ghostCount: Number(e.target.value) } : { ghost: false })}>
            {GHOSTS.map((g) => (
              <option key={g.count} value={g.count}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={prefs.carryNotes} onChange={(e) => onPrefs({ carryNotes: e.target.checked })} /> Show open notes from earlier versions
        </label>
        <label className="check">
          <input type="checkbox" checked={prefs.notifyMentions} onChange={(e) => onPrefs({ notifyMentions: e.target.checked })} data-testid="notify-mentions" /> Tell me when a note @mentions me
        </label>

        <label className="field-label">Playback</label>
        <label className="check">
          <input type="checkbox" checked={prefs.waveform} onChange={(e) => onPrefs({ waveform: e.target.checked })} data-testid="show-waveform" /> Show the sound's waveform under the timeline
        </label>
        <label className="check">
          <input type="checkbox" checked={prefs.playAll} onChange={(e) => onPrefs({ playAll: e.target.checked })} /> {withHint("Play on into the next item", "playAll")}
        </label>

        <label className="field-label">Client links</label>
        <p className="muted small">{config.account ? `Signed in as ${config.account.email}.` : "You'll confirm your email the first time you make a link."}</p>
        {config.account && (
          <button className="btn" onClick={() => onConfig({ ...config, account: null })}>
            Sign out
          </button>
        )}
      </div>
    </Dialog>
  );
}
