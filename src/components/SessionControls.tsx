import type { Live } from "./useLive";
import { Menu } from "./TopBar.js";

/** Start or follow a live session: everyone's playhead follows whoever leads. */
export function SessionControls({ live, place = "folder" }: { live: Live; place?: "folder" | "link" }) {
  const here = live.peers.filter((p) => p.app === "desktop" || p.session);
  if (live.session) {
    return (
      <Menu testId="session" className="is-active" label={<><span className="live-dot" /> Live</>}>
        {(close) => (
          <>
            <div className="menu-note">{live.driving ? "You're leading. Everyone in the session follows your playhead." : `Following ${live.driver?.name ?? "the leader"}.`}</div>
            {live.peers.filter((p) => p.session === live.session).map((p) => (
              <div key={p.peer} className="menu-person">
                <span className="dot" style={{ background: p.color }} /> {p.name} {p.driving && <span className="faint">leading</span>} {p.app === "web" && <span className="faint">browser</span>}{" "}
                {p.ready && p.ready.have < p.ready.of && <span className="faint">{p.ready.of > 1 ? `getting ready, ${p.ready.have} of ${p.ready.of}` : "getting ready"}</span>}
              </div>
            ))}
            <div className="menu-sep" />
            {live.driving ? (
              <button className="menu-item" onClick={() => (live.end(), close())}>End session</button>
            ) : (
              <>
                <button className="menu-item" onClick={() => (live.ask(), close())}>Ask to lead</button>
                <button className="menu-item" onClick={() => (live.leave(), close())}>Leave</button>
              </>
            )}
          </>
        )}
      </Menu>
    );
  }
  return (
    <Menu testId="session" label="Session">
      {(close) => (
        <>
          <div className="menu-note">
            {live.status === "on" ? (here.length ? `${here.map((p) => p.name).join(", ")} ${here.length === 1 ? "has" : "have"} this ${place} open.` : `Nobody else has this ${place} open right now.`) : live.status === "connecting" ? "Connecting…" : "Live sessions are off."}
          </div>
          {live.driver ? (
            <button className="menu-item" onClick={() => (live.join(), close())}>Join {live.driver.name}'s session</button>
          ) : (
            <button className="menu-item" data-testid="start-session" disabled={live.status !== "on"} onClick={() => (live.start(), close())}>
              Start a session
            </button>
          )}
          <div className="menu-note faint">You lead, and everyone who joins follows your playhead, laser pointer and drawings.</div>
        </>
      )}
    </Menu>
  );
}
