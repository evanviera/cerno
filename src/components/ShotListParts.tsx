import { Fragment, useState } from "react";
import type { LeftOut, MediaItem, ProxyProgress, QueuedJob, Shot } from "../types";
import type { Note } from "../lib/state";
import { etaLabel, newCopies } from "../lib/reviewable.js";

// The shot list's preparing line, each row's note, and the files left out.

export interface Prep {
  text: string;
  /** 0–1 while being made here. */
  pct?: number;
}

/** Where an item's review copy is, in words. Null once it plays. */
export function prepOf(item: MediaItem, progress: ProxyProgress | undefined, ready: boolean, queue: QueuedJob[], busy: boolean): Prep | null {
  if (ready) return null;
  if (!item.id) return { text: item.local ? "Reading…" : "Online only" };
  if (progress?.state === "making") {
    const pct = progress.pct ?? 0;
    const left = etaLabel(progress.eta);
    return { text: `Preparing ${Math.round(pct * 100)}%${left ? ` · ${left}` : ""}`, pct };
  }
  if (progress?.state === "claimed") return { text: `Being prepared on ${progress.by ?? "another computer"}` };
  if (progress?.state === "failed") return { text: "Couldn't prepare" };
  if (progress?.state === "offline") return { text: "Online only" };
  const at = newCopies(queue).findIndex((j) => j.id === item.id);
  if (at >= 0) {
    return { text: at === 0 ? "Up next" : `In line · ${at + (busy ? 1 : 0)} ahead` };
  }
  if (!progress) return { text: item.kind === "sequence" ? "Needs a frame rate" : item.local ? "Waiting to prepare" : "Being prepared elsewhere" };
  return { text: "Waiting to prepare" };
}

export function PrepBar({ pct }: { pct: number }) {
  return (
    <span className="prep-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}>
      <span style={{ width: `${Math.max(2, pct * 100)}%` }} />
    </span>
  );
}

/** "Preparing sh040_comp_v001 · 42% · about 3 min left", and how many wait behind it. */
export function PrepHeader({
  shots,
  progress,
  queue,
  checking,
  onPick
}: {
  shots: Shot[];
  progress: Record<string, ProxyProgress>;
  queue: QueuedJob[];
  checking: number;
  onPick: (shot: Shot, item: MediaItem) => void;
}) {
  const making = Object.values(progress).find((p) => p.state === "making");
  const waiting = newCopies(queue).length;
  if (!making && !waiting && !checking) return null;
  let hit: { shot: Shot; item: MediaItem } | null = null;
  if (making)
    for (const s of shots) {
      const v = s.versions.find((x) => x.id === making.id);
      if (v) hit = { shot: s, item: v };
    }
  const pct = making?.pct ?? 0;
  const left = etaLabel(making?.eta);
  return (
    <div className="prep-head" data-testid="prep-head">
      {hit && making ? (
        <button className="prep-now" onClick={() => onPick(hit.shot, hit.item)} title="Show it">
          <span className="prep-line">
            <span className="prep-title">Preparing {hit.item.name}</span>
            <span className="prep-pct">{Math.round(pct * 100)}%</span>
          </span>
          <PrepBar pct={pct} />
          <span className="prep-sub">
            {left || "Working out the time left…"}
            {waiting > 0 && ` · ${waiting} more in line`}
          </span>
        </button>
      ) : waiting > 0 ? (
        <div className="prep-sub">
          {waiting} {waiting === 1 ? "file" : "files"} in line to prepare
        </div>
      ) : null}
      {checking > 0 && (
        <div className="prep-sub" data-testid="checking">
          Checking {checking} {checking === 1 ? "movie" : "movies"}…
        </div>
      )}
    </div>
  );
}

/** Under a file that may be a new version of another shot: asked once, and Cerno remembers the answer for everyone. */
export function MaybeAsk({ of, shot, onSame, onDifferent }: { of: Shot; shot: Shot; onSame: (a: Shot, b: Shot) => void; onDifferent: (b: Shot) => void }) {
  return (
    <div className="maybe-ask" data-testid="maybe-row">
      <span className="maybe-of" title={of.versions.map((v) => v.name).join("\n")}>
        A version of {of.name}?
      </span>
      <button className="link" onClick={() => onSame(of, shot)}>
        Yes, stack it
      </button>
      <button className="link" onClick={() => onDifferent(shot)}>
        No
      </button>
    </div>
  );
}

/** Under a file the search found by one of its notes: the note, one click away. */
export function FoundNote({ n, label, onOpen }: { n: Note; label?: string; onOpen: (n: Note) => void }) {
  return (
    <button className="found-note" data-testid="found-note" title="Go to this note" onClick={() => onOpen(n)}>
      <span className="found-text">{n.text || "A drawing"}</span>
      <span className="faint">{[n.name, label].filter(Boolean).join(" · ")}</span>
    </button>
  );
}

/** A long name wraps after a "_", "-" or ".", not in the middle of a number. */
export function Breakable({ name }: { name: string }) {
  return (name.match(/[^_.-]*[_.-]|[^_.-]+/g) ?? [name]).map((w, i) => (
    <Fragment key={i}>
      {w}
      <wbr />
    </Fragment>
  ));
}

/** A picture of a file, or an empty box until there is one. */
export function Thumb({ src }: { src: string | null }) {
  return <span className="shot-thumb">{src ? <img src={src} alt="" loading="lazy" draggable={false} /> : <span className="shot-thumb-empty" />}</span>;
}

/** A shot's name, shortened so its scene or reel stays readable. */
export function ShotName({ shot, className }: { shot: Shot; className?: string }) {
  if (!shot.part) return <span className={`shot-name-text ${className ?? ""}`}>{shot.name}</span>;
  return (
    <span className={`shot-name-parts ${className ?? ""}`} title={shot.name}>
      <span className="shot-name-text">{shot.base}</span>
      <span className="shot-part"> · {shot.part}</span>
    </span>
  );
}

const WHY = { "no-picture": "Sound only", unreadable: "Can't be read", failed: "Couldn't prepare" } as const;

/** Files in the folder that can't be reviewed, folded away at the bottom. */
export function LeftOutList({ leftOut, onRetry, onRecheck }: { leftOut: LeftOut[]; onRetry: (item: MediaItem) => void; onRecheck: (item: MediaItem) => void }) {
  const [open, setOpen] = useState(false);
  if (!leftOut.length) return null;
  return (
    <div className="left-out" data-testid="left-out">
      <button className="left-out-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="chev">{open ? "▾" : "▸"}</span>
        {leftOut.length} {leftOut.length === 1 ? "file" : "files"} can't be reviewed
      </button>
      {open && (
        <div className="left-out-rows">
          <p className="left-out-why">Sound-only movies and files that can't be read aren't listed. They stay in the folder, untouched.</p>
          {leftOut.map(({ item, why, reason }) => (
            <div key={item.id || item.paths[0]} className="left-out-row" data-testid="left-out-row" title={reason ?? undefined}>
              <span className="left-out-name">{item.paths[0]}</span>
              <span className="left-out-reason">
                {WHY[why]}
                {why === "failed" && (
                  <button className="link" onClick={() => onRetry(item)}>
                    Try again
                  </button>
                )}
                {why === "unreadable" && (
                  <button className="link" onClick={() => onRecheck(item)}>
                    Check again
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
