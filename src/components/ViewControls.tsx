import type { Prefs } from "../lib/prefs";
import { withHint } from "../lib/keymap.js";
import { HOLD_NEXT, HOLD_NEXT_SECONDS } from "../lib/state.js";
import { Menu } from "./TopBar.js";
import { MATTES, anyGuide } from "./Guides.js";

// The right end of the transport: how drawings show, guides, playing the list through, full screen.

type GuidePrefs = Pick<Prefs, "matte" | "matteOpacity" | "guideThirds" | "guideSafe" | "guideCenter" | "playAll" | "hold" | "ghost" | "ghostCount">;

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** How long a drawing stays up, in words (this menu and Settings). */
export const HOLDS: { hold: number; label: string }[] = [
  { hold: 0, label: "On its frame only" },
  ...[2, 4, 8, 12, 24].map((n) => ({ hold: n, label: `${n} more frames` })),
  { hold: HOLD_NEXT, label: `Until the next drawing (${HOLD_NEXT_SECONDS} s at most)` }
];
export const GHOSTS: { count: number; label: string }[] = [
  { count: 0, label: "None" },
  { count: 1, label: "One on each side" },
  { count: 2, label: "Two on each side" },
  { count: 3, label: "Three on each side" }
];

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
      {!isStill && (
        <Menu
          testId="drawings-menu"
          className="menu-up"
          label={
            <span className={`guides-label ${prefs.hold ? "is-on" : ""}`} title="Drawings: how long they stay, and ghosts">
              <Icon d="M3 5 H9 V11 H3 Z M7 3 H12 V9 M10 13 H14 M12 11 V15" />
            </span>
          }
        >
          {(close) => (
            <>
              <div className="menu-note">Keep a drawing up</div>
              {HOLDS.map((h) => (
                <button key={h.hold} className={`menu-item ${prefs.hold === h.hold ? "is-on" : ""}`} data-testid={`hold-${h.hold}`} onClick={() => (setPrefs({ hold: h.hold }), close())}>
                  {check(prefs.hold === h.hold)}
                  {h.label}
                </button>
              ))}
              <div className="menu-sep" />
              <div className="menu-note">Ghosts of nearby drawings, while you draw</div>
              {GHOSTS.map((g) => {
                const is = (prefs.ghost ? prefs.ghostCount : 0) === g.count;
                return (
                  <button key={g.count} className={`menu-item ${is ? "is-on" : ""}`} data-testid={`ghosts-${g.count}`} onClick={() => (setPrefs(g.count ? { ghost: true, ghostCount: g.count } : { ghost: false }), close())}>
                    {check(is)}
                    {g.label}
                  </button>
                );
              })}
            </>
          )}
        </Menu>
      )}
      <Menu
        testId="guides-menu"
        className={`menu-up ${on ? "is-active" : ""}`}
        label={
          <span className={`guides-label ${on ? "is-on" : ""}`} title={withHint("Guides", "guides")}>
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
        <button className={`icon-btn ${prefs.playAll ? "is-on" : ""}`} data-testid="play-all" title={withHint(prefs.playAll ? "Playing the list through" : "Play the list through", "playAll")} onClick={() => setPrefs({ playAll: !prefs.playAll })}>
          <Icon d="M2 4 H9 M2 8 H9 M2 12 H6 M11 9 L14 11 L11 13 Z" />
        </button>
      )}
      <button className={`icon-btn ${full ? "is-on" : ""}`} data-testid="full-screen" title={withHint(full ? "Leave full screen" : "Full screen", "fullScreen")} onClick={onFull}>
        {full ? <Icon d="M6 2 V6 H2 M10 2 V6 H14 M6 14 V10 H2 M10 14 V10 H14" /> : <Icon d="M2 6 V2 H6 M14 6 V2 H10 M2 10 V14 H6 M14 10 V14 H10" />}
      </button>
    </span>
  );
}
