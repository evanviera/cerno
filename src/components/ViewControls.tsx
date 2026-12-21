import type { Prefs } from "../lib/prefs";
import { hint } from "../lib/keymap.js";
import { Menu } from "./TopBar.js";
import { MATTES, anyGuide } from "./Guides.js";

// The right end of the transport: guides, playing the list through, full screen.

type GuidePrefs = Pick<Prefs, "matte" | "matteOpacity" | "guideThirds" | "guideSafe" | "guideCenter" | "playAll">;

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

interface Props {
  prefs: GuidePrefs;
  setPrefs: (p: Partial<Prefs>) => void;
  isStill: boolean;
  full: boolean;
  onFull: () => void;
}

export function ViewControls({ prefs, setPrefs, isStill, full, onFull }: Props) {
  const on = anyGuide(prefs);
  const check = (v: boolean) => (v ? "✓ " : "");
  return (
    <span className="view-controls">
      <Menu
        testId="guides-menu"
        className={`menu-up ${on ? "is-active" : ""}`}
        label={
          <span className={`guides-label ${on ? "is-on" : ""}`} title={`Guides (${hint("guides")})`}>
            <Icon d="M2 5 H14 M2 11 H14 M5 2 V14 M11 2 V14" />
          </span>
        }
      >
        {(close) => (
          <>
            <div className="menu-note">Matte</div>
            <button className={`menu-item ${!prefs.matte ? "is-on" : ""}`} onClick={() => (setPrefs({ matte: null }), close())}>
              {check(!prefs.matte)}None
            </button>
            {MATTES.map((m) => (
              <button key={m.label} className={`menu-item ${prefs.matte === m.ratio ? "is-on" : ""}`} data-testid={`matte-${m.ratio.toFixed(2)}`} onClick={() => (setPrefs({ matte: m.ratio }), close())}>
                {check(prefs.matte === m.ratio)}
                {m.label}
              </button>
            ))}
            {prefs.matte && (
              <label className="menu-item menu-range">
                Darkness
                <input type="range" min={0.3} max={1} step={0.05} value={prefs.matteOpacity} onChange={(e) => setPrefs({ matteOpacity: Number(e.target.value) })} />
              </label>
            )}
            <div className="menu-sep" />
            <button className="menu-item" data-testid="guide-thirds" onClick={() => setPrefs({ guideThirds: !prefs.guideThirds })}>
              {check(prefs.guideThirds)}Rule of thirds
            </button>
            <button className="menu-item" onClick={() => setPrefs({ guideSafe: !prefs.guideSafe })}>
              {check(prefs.guideSafe)}Title and action safe
            </button>
            <button className="menu-item" onClick={() => setPrefs({ guideCenter: !prefs.guideCenter })}>
              {check(prefs.guideCenter)}Center
            </button>
          </>
        )}
      </Menu>
      {!isStill && (
        <button className={`icon-btn ${prefs.playAll ? "is-on" : ""}`} data-testid="play-all" title={`${prefs.playAll ? "Playing the list through" : "Play the list through"} (${hint("playAll")})`} onClick={() => setPrefs({ playAll: !prefs.playAll })}>
          <Icon d="M2 4 H9 M2 8 H9 M2 12 H6 M11 9 L14 11 L11 13 Z" />
        </button>
      )}
      <button className={`icon-btn ${full ? "is-on" : ""}`} data-testid="full-screen" title={`${full ? "Leave full screen" : "Full screen"} (${hint("fullScreen")})`} onClick={onFull}>
        {full ? <Icon d="M6 2 V6 H2 M10 2 V6 H14 M6 14 V10 H2 M10 14 V10 H14" /> : <Icon d="M2 6 V2 H6 M14 6 V2 H10 M2 10 V14 H6 M14 10 V14 H10" />}
      </button>
    </span>
  );
}
