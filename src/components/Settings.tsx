import { useState } from "react";
import type { AppConfig } from "../types";
import { THEMES, type Prefs } from "../lib/prefs.js";
import { Dialog } from "./Dialog.js";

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
          Keep a drawing on screen for
          <select value={prefs.hold} onChange={(e) => onPrefs({ hold: Number(e.target.value) })}>
            {[0, 2, 4, 8, 12, 24].map((h) => (
              <option key={h} value={h}>
                {h === 0 ? "its frame only" : `${h} more frames`}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={prefs.ghost} onChange={(e) => onPrefs({ ghost: e.target.checked })} /> Show nearby drawings faintly while drawing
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
          <input type="checkbox" checked={prefs.playAll} onChange={(e) => onPrefs({ playAll: e.target.checked })} /> Play on into the next item (Shift+P)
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
