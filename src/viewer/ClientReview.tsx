import { useEffect, useMemo, useRef, useState } from "react";
import type { MediaItem, Shot } from "../types";
import type { Command } from "../lib/keymap";
import type { Note } from "../lib/state";
import type { Status } from "../lib/events";
import type { PlayerState } from "../player/player";
import type { ShareLink } from "./useShareLink";
import { noteBeside, reduce, statusOf } from "../lib/state.js";
import { publicKey } from "../lib/events.js";
import { useMedia, type MediaLoader } from "../player/useMedia.js";
import { TopBar } from "../components/TopBar.js";
import { Viewer, type CompareMode } from "../components/Viewer.js";
import { Transport } from "../components/Transport.js";
import { NotesPanel, type NotesPanelHandle } from "../components/NotesPanel.js";
import { SessionControls } from "../components/SessionControls.js";
import { Shortcuts, useKeymap } from "../components/Shortcuts.js";
import { STATUS_LABEL } from "../components/ShotList.js";
import { useReviewKeys } from "../components/useReviewKeys.js";
import { runDrawing, runPlayback } from "../components/playbackKeys.js";
import { useNoteDrawing } from "../components/useNoteDrawing.js";
import { useLive } from "../components/useLive.js";
import { useView } from "../components/useView.js";
import { PEN_COLORS, PEN_WIDTHS } from "../lib/prefs.js";
import { browserSecret } from "./useShareLink.js";
import { saveCopy } from "./download.js";
import { touchOnly, useSmall } from "./useSmall.js";

/** Commands the client viewer has no use for. */
const APP_ONLY: Command[] = ["playAll", "addToList", "guides", "fullScreen", "toggleList", "toggleNotes"];
const NO_GUIDES = { matte: null, matteOpacity: 0.85, guideThirds: false, guideSafe: false, guideCenter: false };

// The review a client sees in their browser: the versions they were sent,
// notes and drawings, Approve / Request changes, and live sessions with the
// team. Same player and drawing as the app.

/** The link's items as shots, in the order they were sent. */
export function shotsFrom(link: ShareLink): Shot[] {
  const out: Shot[] = [];
  for (const it of link.manifest?.items ?? []) {
    let s = out.find((x) => x.key === it.shot);
    if (!s) out.push((s = { key: it.shot, name: it.shot, dir: "", versions: [] }));
    s.versions.push({ id: it.id, kind: it.kind, paths: [], name: it.name, shot: it.shot, version: s.versions.length + 1, label: it.label, size: 0, mtime: 0, local: true });
  }
  return out;
}

const toBuffer = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

function usePoster(link: Pick<ShareLink, "file">, media: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const { file } = link;
  useEffect(() => {
    let u: string | null = null;
    let dead = false;
    setUrl(null);
    if (!media) return;
    file(media, "poster.jpg")
      .then((b) => !dead && setUrl((u = URL.createObjectURL(new Blob([toBuffer(b)], { type: "image/jpeg" })))))
      .catch(() => {});
    return () => {
      dead = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [file, media]);
  return url;
}

function ClientShot({ link, shot, on, status, onPick }: { link: ShareLink; shot: Shot; on: boolean; status: Status; onPick: () => void }) {
  const top = shot.versions[shot.versions.length - 1];
  const img = usePoster(link, top.id);
  return (
    <button className={`shot ${on ? "is-on" : ""}`} onClick={onPick} data-testid="shot" data-shot={shot.name}>
      <span className="shot-thumb">{img ? <img src={img} alt="" draggable={false} /> : <span className="shot-thumb-empty" />}</span>
      <span className="shot-text">
        <span className="shot-name">{shot.name}</span>
        <span className="shot-meta">
          <span className={`dot status-${status}`} title={STATUS_LABEL[status]} />
          {top.label}
          {shot.versions.length > 1 && <span className="faint"> · {shot.versions.length} versions</span>}
        </span>
      </span>
    </button>
  );
}

function daysLeft(expires: number) {
  const d = Math.ceil((expires - Date.now()) / 86_400_000);
  return d <= 1 ? "This link ends tomorrow" : `This link works for ${d} more days`;
}

export function ClientReview({ link, service, name, linkKey }: { link: ShareLink; service: string; name: string; linkKey: string }) {
  const manifest = link.manifest!;
  const shots = useMemo(() => shotsFrom(link), [link]);
  const state = useMemo(() => reduce(link.events), [link.events]);
  const me = useMemo(() => publicKey(browserSecret()), []);
  const [shotKey, setShotKey] = useState<string | null>(null);
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [color, setColor] = useState<string>(PEN_COLORS[0]);
  const [width, setWidth] = useState<number>(PEN_WIDTHS[1]);
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const [compare, setCompare] = useState<{ mode: CompareMode; other: string; split: number; opacity: number; offset: number } | null>(null);
  const [pstate, setPstate] = useState<PlayerState | null>(null);
  const [help, setHelp] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const notesRef = useRef<NotesPanelHandle>(null);
  const jRate = useRef(1);
  useKeymap();
  const small = useSmall();

  const shot = shots.find((s) => s.key === shotKey) ?? shots[0] ?? null;
  const item = shot ? shot.versions.find((v) => v.id === mediaId) ?? shot.versions[shot.versions.length - 1] : null;
  const shared = item ? manifest.items.find((i) => i.id === item.id) ?? null : null;
  const meta = shared?.meta ?? null;

  const loaderFor = (id: string, cmp = false): MediaLoader | null => {
    const it = manifest.items.find((i) => i.id === id);
    if (!it) return null;
    return {
      key: cmp ? `cmp:${id}` : id,
      meta: it.meta,
      maxFrames: cmp ? 36 : undefined,
      lean: cmp,
      bytes: async (f) => (it.files.includes(f) ? toBuffer(await link.file(id, f)) : null),
      source: async (f) => (!it.files.includes(f) ? null : f === "review.mp4" || f === "scrub.mp4" ? link.copy(id, f) : link.source(id, f)),
      imageUrl: async (f) => (it.files.includes(f) ? URL.createObjectURL(new Blob([toBuffer(await link.file(id, f))], { type: "image/jpeg" })) : null)
    };
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const loader = useMemo(() => (item ? loaderFor(item.id) : null), [item?.id]);
  const media = useMedia(loader);
  const poster = usePoster(link, item?.id ?? null);
  const otherItem = compare ? shot?.versions.find((v) => v.id === compare.other) ?? null : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const otherLoader = useMemo(() => (otherItem ? loaderFor(otherItem.id, true) : null), [otherItem?.id]);
  const otherMedia = useMedia(otherLoader);
  const p = media.player;

  useEffect(() => {
    if (!p) {
      setPstate(null);
      return;
    }
    return p.subscribe(setPstate);
  }, [p]);

  const flash = (t: string) => {
    setToast(t);
    window.setTimeout(() => setToast((c) => (c === t ? null : c)), 2600);
  };

  const live = useLive({
    roomKey: linkKey,
    service,
    name,
    app: "web",
    player: p,
    media: item?.id ?? null,
    shot: shot?.key ?? null,
    fps: p?.fps ?? 24,
    pstate,
    items: item ? [item.id] : [],
    onFollow: (_s, m) => {
      const it = manifest.items.find((i) => i.id === m);
      if (!it) return;
      setShotKey(it.shot);
      setMediaId(m);
    }
  });

  // In a session: this browser is ready once the version on screen is open.
  const inSession = !!live.session;
  const loaded = !media.loading && !media.error && !!(media.player || media.still);
  const { report } = live;
  useEffect(() => report(inSession ? { have: loaded ? 1 : 0, of: 1, pct: loaded ? 1 : 0 } : null), [report, inSession, loaded]);

  const frame = pstate?.frame ?? 0;
  const notes = useMemo(() => (item ? state.notes.get(item.id) ?? [] : []), [state, item]);
  const status: Status = item ? statusOf(state, item.id) : "review";

  const send = async (body: Parameters<ShareLink["post"]>[0], done?: string) => {
    try {
      const e = await link.post(body, name);
      if (done) flash(done);
      return e;
    } catch (err) {
      flash(err instanceof Error ? err.message : "Couldn't send that. Try again.");
      return null;
    }
  };

  const selectNote = (n: Note) => {
    setActiveNote(n.id);
    p?.pause();
    void p?.seek(n.frame);
  };

  const drawing = useNoteDrawing({
    itemId: item?.id ?? null,
    notes,
    me,
    live,
    goTo: selectNote,
    edit: async (n, strokes) => !!(await send({ kind: "edit", target: n.id, drawing: strokes })),
    remove: async (n) => !!(await send({ kind: "delete", target: n.id })),
    flash
  });
  const saveNote = async (text: string, range: boolean, at: number) => {
    if (!item) return;
    const loop = pstate?.loop;
    const e = await send({ kind: "note", media: item.id, frame: range && loop ? loop.in : at, frameEnd: range && loop ? loop.out : undefined, text, drawing: drawing.strokes.length ? drawing.strokes : undefined });
    if (!e) return;
    drawing.reset();
    drawing.setTool(null);
    setActiveNote(e.id);
    live.clearLive();
  };

  const setStatus = (s: Status) => item && void send({ kind: "status", media: item.id, status: s }, s === "approved" ? `${shot?.name} ${item.label} approved. Thank you!` : s === "changes" ? "Sent. The team will see you asked for changes." : undefined);

  const pick = (s: Shot, v?: MediaItem) => {
    setShotKey(s.key);
    setMediaId(v?.id ?? null);
    setActiveNote(null);
    setCompare(null);
  };

  const [saving, setSaving] = useState<number | null>(null);
  const download = async () => {
    if (!item || !shared || saving !== null) return;
    const still = shared.kind === "image";
    setSaving(0);
    try {
      const src = await link.source(item.id, still ? "still.jpg" : "review.mp4");
      await saveCopy(src, `${shared.shot}_${shared.label}${still ? ".jpg" : ".mp4"}`, still ? "image/jpeg" : "video/mp4", setSaving);
    } catch (e) {
      flash(e instanceof Error ? e.message : "The download stopped. Try again.");
    } finally {
      setSaving(null);
    }
  };

  const versions = shot?.versions ?? [];
  const vIndex = versions.findIndex((v) => v.id === item?.id);
  const sIndex = shot ? shots.indexOf(shot) : -1;

  const view = useView(item?.id ?? null);
  useReviewKeys((c: Command) => {
    if (runPlayback(c, p, frame, jRate) || runDrawing(c, drawing, p)) return;
    if (c !== "fullScreen" && c !== "leave" && view.run(c)) return;
    switch (c) {
      case "prevVersion":
        if (vIndex > 0) setMediaId(versions[vIndex - 1].id);
        return;
      case "nextVersion":
        if (vIndex >= 0 && vIndex < versions.length - 1) setMediaId(versions[vIndex + 1].id);
        return;
      case "prevShot":
        if (sIndex > 0) pick(shots[sIndex - 1]);
        return;
      case "nextShot":
        if (sIndex >= 0 && sIndex < shots.length - 1) pick(shots[sIndex + 1]);
        return;
      case "mute":
        p?.setMuted(!p.state.muted);
        return;
      case "prevNote":
      case "nextNote": {
        const next = noteBeside(notes, frame, c === "nextNote" ? 1 : -1);
        if (next) selectNote(next);
        return;
      }
      case "note":
        p?.pause();
        notesRef.current?.focus();
        return;
      case "approve":
        setStatus("approved");
        return;
      case "compare":
        if (compare) setCompare(null);
        else if (versions.length > 1) setCompare({ mode: "wipe", other: versions[vIndex > 0 ? vIndex - 1 : 1].id, split: 0.5, opacity: 0.5, offset: 0 });
        return;
      case "help":
        setHelp(true);
        return;
    }
    return false;
  });

  return (
    <div className={`project is-client ${shots.length > 1 ? "has-list" : ""}`} style={{ ["--shape" as string]: meta ? `${meta.width} / ${meta.height}` : "16 / 9" }}>
      {shots.length > 1 && (
        <nav className="shot-list" data-testid="shot-list">
          <header className="side-head">
            <span className="side-title" title={manifest.title}>
              {manifest.title}
            </span>
          </header>
          <div className="shots">
            {shots.map((s) => (
              <ClientShot key={s.key} link={link} shot={s} on={s.key === shot?.key} status={statusOf(state, s.versions[s.versions.length - 1].id)} onPick={() => pick(s)} />
            ))}
          </div>
        </nav>
      )}
      <main className="main">
        <div className="client-bar">
          <span>
            <b>{manifest.title}</b> from {manifest.from}
          </span>
          <span className="faint">{link.info ? daysLeft(link.info.expires) : ""}</span>
        </div>
        {shot && item && (
          <TopBar
            shot={shot}
            item={item}
            status={status}
            mark={state.status.get(item.id)}
            compare={compare?.mode ?? null}
            compareWith={compare?.other ?? null}
            allShots={[shot]}
            ready={() => true}
            onVersion={(v) => setMediaId(v.id)}
            onStatus={setStatus}
            onCompare={(mode, other) => setCompare(mode && other ? { mode, other, split: compare?.split ?? 0.5, opacity: compare?.opacity ?? 0.5, offset: compare?.offset ?? 0 } : null)}
            actions={
              <>
                <SessionControls live={live} />
                {manifest.downloads && (
                  <button className="btn" data-testid="download" disabled={saving !== null} onClick={() => void download()}>
                    {saving === null ? "Download" : `Downloading ${Math.round(saving * 100)}%`}
                  </button>
                )}
                {status !== "changes" && (
                  <button className="btn" data-testid="request-changes" onClick={() => setStatus("changes")}>
                    Request changes
                  </button>
                )}
                {status !== "approved" && (
                  <button className="btn is-primary" data-testid="approve" onClick={() => setStatus("approved")}>
                    Approve
                  </button>
                )}
              </>
            }
          />
        )}
        {live.banner}
        {!item || !meta ? (
          <div className="stage-empty">Nothing to review in this link.</div>
        ) : media.error ? (
          <div className="stage-empty">{media.error}</div>
        ) : (
          <Viewer
            media={media}
            meta={meta}
            poster={poster}
            state={pstate}
            notes={notes}
            activeNote={activeNote}
            drawing={drawing}
            color={color}
            width={width}
            hold={0}
            ghosts={0}
            strip={null}
            pad={small ? 0 : undefined}
            zoom={view.zoom}
            onZoom={view.setZoom}
            guides={NO_GUIDES}
            jumping={view.jumping}
            onJumping={view.setJumping}
            fitted={view.fitted}
            compare={compare && otherItem ? { mode: compare.mode, media: otherMedia, label: otherItem.label, mainLabel: item.label, offset: compare.offset, split: compare.split, opacity: compare.opacity } : null}
            live={live.overlay}
            onStroke={(s) => (drawing.add(s), live.clearLive())}
            onEditDrawing={drawing.pickUp}
            onDrawing={live.drawing}
            onPointer={live.pointer}
            onSeek={(f, drag) => {
              if (p?.state.playing) p.pause();
              void p?.seek(f, drag);
            }}
            onTick={(id) => {
              const n = notes.find((x) => x.id === id);
              if (n) selectNote(n);
            }}
            onSplit={(split) => compare && setCompare({ ...compare, split })}
          />
        )}
        {item && meta && (
          <Transport
            state={pstate}
            isStill={meta.kind === "image"}
            drawing={drawing}
            color={color}
            width={width}
            onPlay={() => p?.toggle()}
            onStep={(d) => void p?.step(d)}
            onLoopToggle={() => p?.setLooping(!p.state.looping)}
            onRate={(r) => p?.setRate(r)}
            onMute={() => p?.setMuted(!p.state.muted)}
            onTool={(t) => (drawing.setTool(t), t && p?.pause())}
            onColor={setColor}
            onWidth={setWidth}
          />
        )}
      </main>
      <NotesPanel
        ref={notesRef}
        item={item?.id ?? null}
        notes={notes}
        earlier={[]}
        meta={meta}
        frame={frame}
        loop={pstate?.loop ?? null}
        me={me}
        pendingStrokes={drawing.strokes.length}
        activeId={activeNote}
        canWrite={!!item && !!meta}
        keys={!touchOnly()}
        onSelect={selectNote}
        onHold={() => p?.hold() ?? 0}
        onAdd={(t, r, at) => void saveNote(t, r, at)}
        onReply={(n, t) => void send({ kind: "reply", target: n.id, text: t })}
        onEdit={(n, t) => void send({ kind: "edit", target: n.id, text: t })}
        onDelete={(n) => void send({ kind: "delete", target: n.id })}
        onClearStrokes={drawing.clear}
        onEditDrawing={drawing.open}
        changing={drawing.note}
        onSaveDrawing={() => void drawing.save()}
        onCancelDrawing={() => (drawing.reset(), drawing.setTool(null))}
      />
      {help && <Shortcuts hide={APP_ONLY} onClose={() => setHelp(false)} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
