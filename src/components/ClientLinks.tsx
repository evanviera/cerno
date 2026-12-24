import { useEffect, useMemo, useState } from "react";
import type { MediaItem, Shot } from "../types";
import type { ShareInfo } from "../lib/events";
import type { Opens } from "../lib/share";
import type { LinkSessions } from "./useLinkSessions";
import type { Project } from "./useProject";
import type { Shares } from "./useShares";
import { linkRows, openedLabel, untilLabel, whenLabel, type LinkRow, type LinkVersion } from "../lib/clientLinks.js";
import { statusOf } from "../lib/state.js";
import { sizeLabel } from "../lib/reviewable.js";
import { Dialog } from "./Dialog.js";
import { STATUS_LABEL } from "./ShotList.js";

// Every link the team has sent to clients from this project: what's in it, who
// made it, whether it was opened, what the client wrote, and the ones that ended.

interface Props {
  project: Project;
  shares: Shares;
  sessions: LinkSessions;
  poster: (item: MediaItem) => string | null;
  /** Open a version, with its notes. */
  onOpen: (shot: Shot, item: MediaItem) => void;
  onNew: () => void;
  onClose: () => void;
  flash: (t: string) => void;
}

/** Versions shown before "Show all". */
const SHOWN = 6;
const ASK_MS = 20_000;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How often each link was opened, asked again while the page is up. */
function useOpens(shares: Shares, ids: string): Record<string, Opens | null> {
  const [opens, setOpens] = useState<Record<string, Opens | null>>({});
  const ask = shares.opens;
  useEffect(() => {
    if (!ids) return;
    let dead = false;
    const all = () => {
      for (const id of ids.split(","))
        void ask(id).then(
          (o) => !dead && setOpens((was) => ({ ...was, [id]: o })),
          () => {}
        );
    };
    all();
    const t = window.setInterval(all, ASK_MS);
    return () => {
      dead = true;
      window.clearInterval(t);
    };
  }, [ask, ids]);
  return opens;
}

function Version({ v, project, poster, onOpen }: { v: LinkVersion } & Pick<Props, "project" | "poster" | "onOpen">) {
  const { shot, item } = v;
  if (!shot || !item) return <div className="link-version is-gone">A version that isn't in the folder any more</div>;
  const img = poster(item);
  const status = statusOf(project.state, v.id);
  return (
    <button className="link-version" data-testid="link-version" title={`Open ${item.name}`} onClick={() => onOpen(shot, item)}>
      <span className="shot-thumb">{img && <img src={img} alt="" draggable={false} />}</span>
      <span className="link-version-text">
        <span className="link-version-name">
          {shot.name} <span className="muted">{item.label}</span>
        </span>
        <span className="link-version-facts">
          <span className={`dot status-${status}`} /> {STATUS_LABEL[status]}
          {v.notes > 0 && ` · ${plural(v.notes, "client note")}`}
        </span>
      </span>
    </button>
  );
}

export function ClientLinks({ project, shares, sessions, poster, onOpen, onNew, onClose, flash }: Props) {
  const { working, ended } = useMemo(() => linkRows(project.state, project.shots, project.clientFrom, Date.now()), [project.state, project.shots, project.clientFrom]);
  const opens = useOpens(shares, working.map((r) => r.link.id).join());
  const [all, setAll] = useState<string[]>([]);
  const [past, setPast] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [storage, setStorage] = useState<{ used: number; cap: number } | null>(null);
  const { storage: askStorage } = shares;
  useEffect(() => {
    let dead = false;
    void askStorage().then((s) => !dead && setStorage(s));
    return () => {
      dead = true;
    };
  }, [askStorage, working.length]);

  const copy = (s: ShareInfo) =>
    navigator.clipboard.writeText(s.url).then(
      () => flash("Link copied"),
      () => flash("Couldn't copy the link")
    );
  const takeDown = async (s: ShareInfo) => {
    setBusy(true);
    const ok = await shares.remove(s);
    setBusy(false);
    setAsking(null);
    flash(ok ? `${s.title} is taken down` : "Couldn't reach the review service, so the link still works. Try again in a moment.");
  };

  const row = (r: LinkRow) => {
    const { link } = r;
    const now = Date.now();
    const room = sessions.rooms.find((x) => x.link.id === link.id);
    const here = room?.people.filter((p) => p.app === "web").map((p) => p.name) ?? [];
    const shown = all.includes(link.id) ? r.versions : r.versions.slice(0, SHOWN);
    const facts = [
      `Made by ${link.by === project.me ? "you" : link.name} ${whenLabel(link.at, now)}`,
      !r.ended ? untilLabel(link.expires, now) : r.ended.why === "expired" ? `Expired ${whenLabel(r.ended.at, now)}` : `Taken down by ${r.ended.name} ${whenLabel(r.ended.at, now)}`,
      link.password && "Password",
      link.downloads && "Download allowed",
      link.notes && "With the team's notes"
    ].filter(Boolean);
    const seen = r.ended ? "" : openedLabel(opens[link.id], now);
    const wrote = r.notes ? `${plural(r.notes, "note")} from ${r.names.join(", ")}` : "No client notes";
    return (
      <section key={link.id} className={`client-link ${r.ended ? "is-ended" : ""}`} data-testid="client-link" aria-label={link.title}>
        <div className="client-link-head">
          <span className="client-link-title" title={link.title}>
            {link.title}
          </span>
          {!r.ended && (
            <>
              <button className="btn is-small" onClick={() => void copy(link)}>
                Copy link
              </button>
              <button className="btn is-small" title="Review live with the team and anyone who has this link" onClick={() => ((room?.leader ? sessions.join : sessions.start)(link), onClose())}>
                {room?.leader ? `Join ${room.leader.name}` : "Start session"}
              </button>
              {shares.owned(link.id) && (
                <button className="btn is-small" onClick={() => setAsking(link.id)}>
                  Take down
                </button>
              )}
            </>
          )}
        </div>
        <div className="client-link-facts">{facts.join(" · ")}</div>
        <div className="client-link-seen" data-testid="link-seen">
          {here.length > 0 && (
            <span className="client-link-here">
              <span className="live-dot" /> {here.join(", ")} {here.length === 1 ? "has" : "have"} it open now
            </span>
          )}
          <span>{[seen, wrote].filter(Boolean).join(" · ")}</span>
        </div>
        {asking === link.id && (
          <div className="client-link-ask">
            <span>The client won't be able to open it any more. Their notes stay in the project.</span>
            <button className="btn is-small" disabled={busy} onClick={() => setAsking(null)}>
              Keep it
            </button>
            <button className="btn is-small" data-testid="take-down" disabled={busy} onClick={() => void takeDown(link)}>
              Take it down
            </button>
          </div>
        )}
        <div className="link-versions">
          {shown.map((v) => (
            <Version key={v.id} v={v} project={project} poster={poster} onOpen={onOpen} />
          ))}
        </div>
        {shown.length < r.versions.length && (
          <button className="link" onClick={() => setAll([...all, link.id])}>
            Show all {r.versions.length} versions
          </button>
        )}
        {!r.ended && !shares.owned(link.id) && <div className="client-link-facts">Only the computer that made this link can take it down.</div>}
      </section>
    );
  };

  return (
    <Dialog title="Client links" onClose={onClose} page testId="client-links">
      <div className="client-links-bar">
        <span className="muted small">
          {working.length ? `${plural(working.length, "link")} working` : "No links working right now"}
          {storage && storage.used > 0 && ` · ${sizeLabel(storage.used)} of ${sizeLabel(storage.cap)} used`}
        </span>
        <button className="btn is-primary" onClick={onNew}>
          New link
        </button>
      </div>
      {working.map(row)}
      {!working.length && !ended.length && <p className="muted">When you send versions to a client, their links are listed here, with whether they've been opened and what the client wrote.</p>}
      {ended.length > 0 && (
        <>
          <button className="link client-links-past" data-testid="ended-links" aria-expanded={past} onClick={() => setPast(!past)}>
            {past ? "▾" : "▸"} {plural(ended.length, "ended link")}
          </button>
          {past && ended.map(row)}
        </>
      )}
    </Dialog>
  );
}
