import type { Live } from "./useLive";
import type { LinkRoom, LinkSessions } from "./useLinkSessions";
import { Menu } from "./TopBar.js";

const MAX_LINKS = 6;
const names = (people: { name: string }[]) => people.map((p) => p.name).join(", ");

/** Start or follow a live session: everyone's playhead follows whoever leads.
 *  In the app (`links`) you choose who can join: the team, or the team and a client link. */
export function SessionControls({ live, links }: { live: Live; links?: LinkSessions }) {
  const here = live.peers.filter((p) => p.app === "desktop" || p.session);
  // Links with someone there first, then the latest.
  const rooms = [...(links?.rooms ?? [])].reverse().sort((a, b) => Number(b.people.length > 0) - Number(a.people.length > 0)).slice(0, MAX_LINKS);
  const clients = (r: LinkRoom) => r.people.filter((p) => p.app === "web");
  const onLink = (r: LinkRoom) => clients(r).length > 0 && <span className="faint">{names(clients(r))} here</span>;
  if (live.session) {
    const others = rooms.filter((r) => r.link.id !== links?.current?.id && !r.leader);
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
            {live.driving && others.length > 0 && (
              <>
                <div className="menu-note">{links?.current ? "Switch to another client link" : "Let a client link in too"}</div>
                {others.map((r) => (
                  <button key={r.link.id} className="menu-item" data-testid="let-in" title={`${r.link.title}: everyone in the session comes along`} onClick={() => (links!.start(r.link), close())}>
                    <span className="menu-grow">{r.link.title}</span>
                    {onLink(r)}
                  </button>
                ))}
                <div className="menu-sep" />
              </>
            )}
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
            {live.status === "connecting"
              ? "Connecting…"
              : live.status === "off"
                ? "Live sessions are off."
                : here.length
                  ? `${names(here)} ${here.length === 1 ? "has" : "have"} this ${links ? "folder" : "link"} open.`
                  : links
                    ? "Nobody else on the team has this folder open right now."
                    : "Start a session and the team is asked to join in Cerno, if they have the project open."}
          </div>
          {rooms.length > 0 && <div className="menu-note">Start a session. Who can join?</div>}
          {live.driver ? (
            <button className="menu-item" onClick={() => (live.join(), close())}>Join {live.driver.name}'s session</button>
          ) : (
            <button className="menu-item" data-testid="start-session" disabled={live.status !== "on"} onClick={() => (live.start(), close())}>
              {rooms.length > 0 ? "Team only" : "Start a session"}
            </button>
          )}
          {rooms.length > 0 && (
            <>
              {rooms.map((r) => (
                <button key={r.link.id} className="menu-item" data-testid="link-session" title={r.link.title} onClick={() => ((r.leader ? links!.join : links!.start)(r.link), close())}>
                  <span className="menu-grow">{r.leader ? `Join ${r.leader.name} on "${r.link.title}"` : `Team and client link "${r.link.title}"`}</span>
                  {!r.leader && onLink(r)}
                </button>
              ))}
              <div className="menu-sep" />
            </>
          )}
          <div className="menu-note faint">You lead, and everyone who joins follows your playhead, laser pointer and drawings.</div>
        </>
      )}
    </Menu>
  );
}
