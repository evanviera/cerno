import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Backend } from "../ipc";
import type { AppConfig, MediaItem, Shot } from "../types";
import type { Command } from "../lib/keymap";
import type { Note } from "../lib/state";
import type { Prefs } from "../lib/prefs";
import { useProject } from "./useProject.js";
import { useMedia, type MediaLoader } from "../player/useMedia.js";
import type { PlayerState } from "../player/player";
import { noteBeside, shownStatus } from "../lib/state.js";
import { sameMoment } from "../lib/timecode.js";
import { latest, findMedia } from "../lib/shots.js";
import { finder, refOf, type Hit } from "../lib/lists.js";
import { PANEL } from "../lib/prefs.js";
import { Resizer, STAGE_MIN, useWindowWidth } from "./Resizer.js";
import { useNoteMarks } from "./useNoteMarks.js";
import { folderName } from "../lib/folder.js";
import { ShotList } from "./ShotList.js";
import { StageWait } from "./StageWait.js";
import { Menu, TopBar } from "./TopBar.js";
import { Viewer, type CompareMode } from "./Viewer.js";
import { Transport } from "./Transport.js";
import { NotesPanel, type NotesPanelHandle } from "./NotesPanel.js";
import { useNoteDrawing } from "./useNoteDrawing.js";
import { useReviewKeys } from "./useReviewKeys.js";
import { runDrawing, runPlayback } from "./playbackKeys.js";
import { useKeymap } from "./Shortcuts.js";
import { useLists } from "./useLists.js";
import { below } from "./Popover.js";
import { useCorrections } from "./useCorrections.js";
import { useLive } from "./useLive.js";
import { useLinkSessions } from "./useLinkSessions.js";
import { useSessionCopies } from "./useSessionCopies.js";
import type { SendingFiles } from "./useSending";
import type { ShareInfo } from "../lib/events";
import { serviceUrl, sessionItems } from "../lib/live.js";
import { SessionControls } from "./SessionControls.js";
import { ShareDialog } from "./ShareDialog.js";
import { ClientLinks } from "./ClientLinks.js";
import { useShares } from "./useShares.js";
import { useSuite, SuitePicker } from "./SuiteActions.js";
import { MoreMenu } from "./MoreMenu.js";
import { ExportMenu } from "./ExportMenu.js";
import { MarkersDialog } from "./MarkersDialog.js";
import { Download } from "./Icons.js";
import { useNoteJump } from "./useNoteJump.js";
import { usePlayThrough } from "./usePlayThrough.js";
import { ViewControls } from "./ViewControls.js";
import { useView } from "./useView.js";
import { useWave } from "./useWave.js";

interface Props {
  backend: Backend;
  root: string;
  secret: string;
  config: AppConfig;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  onSettings: () => void;
  onKeys: () => void;
  /** The projects opened here, and opening another folder. */
  onOpenFolder: () => void;
  onConfig: (c: AppConfig) => void;
  sending: SendingFiles;
  link: { media: string; frame: number } | null;
}

export function ProjectScreen({ backend, root, secret, config, prefs, setPrefs, onSettings, onKeys, onOpenFolder, onConfig, sending, link }: Props) {
  const project = useProject(backend, root, secret, config.name);
  const { shots, metas, state, me } = project;
  const [shotKey, setShotKey] = useState<string | null>(null);
  /** The version picked, by lib/lists refOf (a file nobody has prepared has no id); null: the shot's latest. */
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const [compare, setCompare] = useState<{ mode: CompareMode; other: string; split: number; opacity: number; offset: number } | null>(null);
  const [pstate, setPstate] = useState<PlayerState | null>(null);
  const [dialog, setDialog] = useState<null | "share" | "links" | "markers">(null);
  const [toast, setToast] = useState<string | null>(null);
  const [liveLink, setLiveLink] = useState<ShareInfo | null>(null);
  const notesRef = useRef<NotesPanelHandle>(null);
  const guidesWere = useRef<Partial<Prefs> | null>(null);
  const winW = useWindowWidth();
  useKeymap();
  const jRate = useRef(1);

  // Stay on the item you're looking at when its shot changes (someone combined or separated versions).
  const lastItem = useRef<string | null>(null);
  const find = useMemo(() => finder(shots, metas), [shots, metas]);
  const shot: Shot | null = useMemo(() => {
    const byKey = shots.find((s) => s.key === shotKey);
    if (byKey && !mediaId) return byKey;
    const id = mediaId ?? (shotKey ? lastItem.current : null);
    return (id ? find(id)?.shot : undefined) ?? byKey ?? shots[0] ?? null;
  }, [shots, shotKey, mediaId, find]);
  const item: MediaItem | null = useMemo(() => {
    const picked = mediaId ? find(mediaId) : null;
    return picked && picked.shot === shot ? picked.item : shot && latest(shot);
  }, [shot, mediaId, find]);
  lastItem.current = item && refOf(item);
  const meta = item?.id ? metas[item.id] ?? null : null;

  // Open a cerno:// link once the shots are known, once: a later change in the folder never pulls you back.
  const followed = useRef<typeof link>(null);
  const landed = useRef<typeof link>(null);
  useEffect(() => {
    if (!link || followed.current === link) return;
    const hit = findMedia(shots, link.media);
    if (hit) {
      followed.current = link;
      setShotKey(hit.shot.key);
      setMediaId(hit.item.id);
    }
  }, [link, shots]);

  const loader: MediaLoader | null = useMemo(
    () => (item?.id && meta ? { key: `${item.id} ${meta.madeAt}`, meta, bytes: (f) => backend.readMedia(root, item.id, f), source: (f) => backend.mediaSource(root, item.id, f), streamUrl: (f) => backend.mediaUrl(root, item.id, f), imageUrl: async (f) => backend.mediaUrl(root, item.id, f) } : null),
    [backend, root, item?.id, meta]
  );
  const media = useMedia(loader);
  const otherHit = compare ? findMedia(shots, compare.other) : null;
  const otherItem = otherHit?.item ?? null;
  const otherLabel = otherHit && otherHit.shot.key !== shot?.key ? `${otherHit.shot.name} ${otherHit.item.label}` : otherItem?.label ?? "";
  const otherMeta = otherItem ? metas[otherItem.id] ?? null : null;
  const otherLoader: MediaLoader | null = useMemo(
    () => (otherItem && otherMeta ? { key: `cmp:${otherItem.id} ${otherMeta.madeAt}`, meta: { ...otherMeta, hasAudio: false }, bytes: (f) => backend.readMedia(root, otherItem.id, f), source: (f) => backend.mediaSource(root, otherItem.id, f), imageUrl: async (f) => backend.mediaUrl(root, otherItem.id, f), maxFrames: 36, lean: true } : null),
    [backend, root, otherItem?.id, otherMeta]
  );
  const otherMedia = useMedia(otherLoader);

  const onFull = useCallback((on: boolean) => void backend.fullscreen(on).catch(() => {}), [backend]);
  const view = useView(item?.id ?? null, onFull);
  const { markFull } = view;
  useEffect(() => backend.onFullscreen((on) => !on && markFull(false)), [backend, markFull]);

  // The sound's waveform under the timeline.
  const wave = useWave(backend, root, prefs.waveform && meta?.wave ? item?.id || null : null);

  const flash = (t: string) => {
    setToast(t);
    window.setTimeout(() => setToast((c) => (c === t ? null : c)), 2600);
  };
  // Stable, with pick and the callbacks for the list below, so it doesn't re-render with every frame.
  const ready = useCallback((id: string) => !!metas[id], [metas]);
  const poster = useCallback((v: MediaItem) => (v.id && metas[v.id] ? backend.mediaUrl(root, v.id, "poster.jpg") : null), [metas, backend, root]);
  const versionFixes = useCorrections({ project, poster, flash });
  const pick = useCallback((s: Shot, v?: MediaItem) => {
    setShotKey(s.key);
    setMediaId(v ? refOf(v) : null);
    setActiveNote(null);
    setCompare(null);
  }, []);
  const pickHit = useCallback((h: Hit) => pick(h.shot, h.item), [pick]);
  const { lists, ui: listsUi } = useLists({ project, ready, poster, item, onPick: pickHit, onEditVersions: versionFixes.edit, onShow: () => setPrefs({ showList: true }), flash });
  const { open } = lists;

  /** What ↑↓ and playing through go by: the open review list, or every file. */
  const order = useMemo(() => (open ? open.entries.flatMap((e) => (e.hit ? [e.hit] : [])) : shots.map((s): Hit => ({ shot: s, item: latest(s) }))), [open, shots]);
  const through = usePlayThrough({ player: media.player, shot, item, order, ready, on: prefs.playAll, setOn: (playAll) => setPrefs({ playAll }), onPick: pickHit, flash });

  useEffect(() => {
    if (!media.player) {
      setPstate(null);
      return;
    }
    const player = media.player;
    player.setMuted(prefs.muted);
    return player.subscribe(setPstate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.player]);

  // Copies made again while you're on them (their color put right) open where you were.
  const lastAt = useRef({ id: "", frame: 0 });
  useEffect(() => {
    const { id, frame } = lastAt.current;
    if (media.player && frame > 0 && id === item?.id) void media.player.seek(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.player]);
  if (media.player && pstate && item?.id) lastAt.current = { id: item.id, frame: pstate.frame };

  useEffect(() => {
    if (!link || landed.current === link || !media.player || item?.id !== link.media) return;
    landed.current = link;
    void media.player.seek(link.frame);
  }, [link, media.player, item?.id]);

  const frame = pstate?.frame ?? 0;
  const notes = useMemo(() => (item?.id ? state.notes.get(item.id) ?? [] : []), [state, item?.id]);
  const earlier = useMemo(() => {
    if (!prefs.carryNotes || !shot || !item) return [];
    return shot.versions
      .slice(0, shot.versions.indexOf(item))
      .filter((v) => v.id)
      .reverse()
      .map((v) => ({ label: v.label, meta: metas[v.id] ?? null, notes: (state.notes.get(v.id) ?? []).filter((n) => !n.resolved) }));
  }, [prefs.carryNotes, shot, item, state, metas]);

  const { unread, mentioned, team } = useNoteMarks({ backend, state, shots, me, myName: config.name, current: item?.id || null, notes, notify: prefs.notifyMentions });

  const live = useLive({
    roomKey: liveLink?.key ?? project.file?.live ?? null,
    service: serviceUrl(config.serviceUrl),
    name: config.name,
    app: "desktop",
    player: media.player,
    media: item?.id || null,
    shot: shot?.key ?? null,
    fps: media.player?.fps ?? 24,
    pstate,
    items: sessionItems(liveLink?.media ?? open?.items.map((v) => v.id), item?.id || null),
    onFollow: (s, m) => {
      const hit = findMedia(shots, m);
      setShotKey(hit?.shot.key ?? s);
      setMediaId(m);
    }
  });
  useSessionCopies(backend, project, live, item?.id || null);
  const shares = useShares({ backend, project, config, flash });
  const linkSessions = useLinkSessions({
    service: shares.service,
    links: shares.list,
    live,
    link: liveLink,
    setLink: setLiveLink,
    media: item?.id || null,
    open: (m) => {
      const hit = findMedia(shots, m);
      if (hit) setShotKey(hit.shot.key);
      setMediaId(m);
    }
  });
  const suite = useSuite({ backend, project, config, flash });

  const selectNote = (n: Note) => {
    setActiveNote(n.id);
    media.player?.pause();
    // A note from an earlier version: the same moment in this one, to see whether it was dealt with.
    const from = metas[n.media];
    void media.player?.seek(n.media === item?.id || !from || !meta ? n.frame : sameMoment(n.frame, from.fps, meta.fps));
  };
  const jump = useNoteJump({
    player: media.player,
    item,
    shots,
    onHere: selectNote,
    onPick: (s, v, n) => {
      pick(s, v);
      setActiveNote(n.id);
    }
  });
  const jumpRef = useRef(jump);
  jumpRef.current = jump;
  const openNote = useCallback((n: Note) => (setPrefs({ showNotes: true }), jumpRef.current(n)), [setPrefs]);

  const drawing = useNoteDrawing({
    itemId: item?.id ?? null,
    notes,
    me,
    live,
    goTo: selectNote,
    edit: (n, strokes) => project.add({ kind: "edit", target: n.id, drawing: strokes }).then(() => true),
    remove: (n) => project.add({ kind: "delete", target: n.id }).then(() => true),
    flash
  });
  const saveNote = async (text: string, range: boolean, at: number) => {
    if (!item?.id) return;
    const loop = pstate?.loop;
    const e = await project.add({ kind: "note", media: item.id, frame: range && loop ? loop.in : at, frameEnd: range && loop ? loop.out : undefined, text, drawing: drawing.strokes.length ? drawing.strokes : undefined });
    drawing.reset();
    drawing.setTool((t) => (t === "pointer" ? t : null));
    setActiveNote(e.id);
    live.clearLive();
  };

  const versions = shot?.versions ?? [];
  const vIndex = versions.findIndex((v) => v === item);
  const stepVersion = (by: 1 | -1) => vIndex >= 0 && versions[vIndex + by] && setMediaId(refOf(versions[vIndex + by]));
  const stepFile = (by: 1 | -1) => {
    // In a list it's this very version; on something that isn't in it, ↓ goes to the first.
    const at = order.findIndex((h) => (open ? h.item === item : h.shot === shot));
    const next = at < 0 ? order[0] : order[at + by];
    if (next) pick(next.shot, open ? next.item : undefined);
  };
  const p = media.player;

  const toggleGuides = () => {
    const on = !!prefs.matte || prefs.guideThirds || prefs.guideSafe || prefs.guideCenter;
    if (on) {
      guidesWere.current = { matte: prefs.matte, guideThirds: prefs.guideThirds, guideSafe: prefs.guideSafe, guideCenter: prefs.guideCenter };
      setPrefs({ matte: null, guideThirds: false, guideSafe: false, guideCenter: false });
    } else setPrefs(guidesWere.current ?? { matte: 2.39 });
  };

  useReviewKeys((c: Command) => {
    if (runPlayback(c, p, frame, jRate)) return;
    if (meta && runDrawing(c, drawing, p)) return;
    if (meta && view.run(c)) return;
    switch (c) {
      case "playAll":
        through.toggle();
        break;
      case "guides":
        toggleGuides();
        break;
      case "leave":
        return false;
      case "mute":
        setPrefs({ muted: !prefs.muted });
        p?.setMuted(!prefs.muted);
        break;
      case "prevVersion":
        stepVersion(-1);
        break;
      case "nextVersion":
        stepVersion(1);
        break;
      case "prevShot":
        stepFile(-1);
        break;
      case "nextShot":
        stepFile(1);
        break;
      case "prevNote":
      case "nextNote": {
        const next = noteBeside(notes, frame, c === "nextNote" ? 1 : -1);
        if (next) selectNote(next);
        break;
      }
      case "note":
        p?.pause();
        notesRef.current?.focus();
        setPrefs({ showNotes: true });
        break;
      case "approve":
        if (item?.id) void project.add({ kind: "status", media: item.id, status: "approved" }).then(() => flash(`${item.label} approved`));
        break;
      case "addToList": {
        const more = document.querySelector('[data-testid="more"]');
        if (item && more) lists.act.menu({ at: below(more), title: item.name, items: [item] });
        break;
      }
      case "compare": {
        const other = versions.slice(0, vIndex).reverse().concat(versions.slice(vIndex + 1)).find((v) => v.id);
        if (compare) setCompare(null);
        else if (other) setCompare({ mode: "wipe", other: other.id, split: 0.5, opacity: 0.5, offset: 0 });
        else flash("There's no other version of this one. Pick another file from Compare.");
        break;
      }
      case "toggleNotes":
        setPrefs({ showNotes: !prefs.showNotes });
        break;
      case "toggleList":
        setPrefs({ showList: !prefs.showList });
        break;
      case "help":
        onKeys();
        break;
    }
  });

  const { retry, recheck } = project;
  const playListRef = useRef(through.playFromTop);
  playListRef.current = through.playFromTop;
  const playList = useCallback(() => playListRef.current(), []);
  const shareList = useCallback(() => setDialog("share"), []);
  const progress = item?.id ? project.progress[item.id] : undefined;
  const title = project.file?.name ?? folderName(root);

  let stage: React.ReactNode;
  if (!shot || !item) {
    stage = <div className="stage-empty">{project.loading ? "Reading the folder…" : "Drop movies, stills or image sequences into this folder to review them."}</div>;
  } else if (!meta || !media.key) {
    stage = <StageWait item={item} project={project} progress={progress} />;
  } else {
    stage = (
      <Viewer
        media={media}
        meta={meta}
        poster={poster(item)}
        state={pstate}
        notes={notes}
        activeNote={activeNote}
        drawing={drawing}
        color={prefs.penColor}
        width={prefs.penWidth}
        hold={prefs.hold}
        ghosts={prefs.ghost ? prefs.ghostCount : 0}
        strip={meta.kind !== "image" ? backend.mediaUrl(root, item.id, "strip.jpg") : null}
        compare={compare && otherItem ? { mode: compare.mode, media: otherMedia, label: otherLabel, mainLabel: item.label, offset: compare.offset, split: compare.split, opacity: compare.opacity } : null}
        live={live.overlay}
        zoom={view.zoom}
        onZoom={view.setZoom}
        guides={prefs}
        wave={wave}
        jumping={view.jumping}
        onJumping={view.setJumping}
        fitted={view.fitted}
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
    );
  }

  return (
    <div className={`project ${view.full ? "is-full" : ""}`} style={{ gridTemplateColumns: `${prefs.showList ? `${prefs.listWidth}px` : "0"} 1fr ${prefs.showNotes ? `${prefs.notesWidth}px` : "0"}` }}>
      {prefs.showList ? (
        <ShotList
          title={title}
          onProjects={onOpenFolder}
          shots={shots}
          state={state}
          progress={project.progress}
          queue={project.queue}
          downloads={project.downloads}
          checking={project.checking}
          loading={project.loading}
          leftOut={project.leftOut}
          maybe={project.maybe}
          onSame={versionFixes.same}
          onDifferent={versionFixes.different}
          onTakeOut={versionFixes.takeOut}
          order={prefs.order}
          group={prefs.groupVersions}
          onPrefs={setPrefs}
          onVersions={versionFixes.edit}
          onRetry={retry}
          onRecheck={recheck}
          ready={ready}
          poster={poster}
          unread={unread}
          mentioned={mentioned}
          current={shot?.key ?? null}
          item={item ?? null}
          lists={lists}
          onPick={pick}
          onNote={openNote}
          onPlayList={playList}
          onShareList={shareList}
        />
      ) : (
        <div />
      )}
      <main className="main">
        {shot && item ? (
          <TopBar
            shot={shot}
            item={item}
            status={shownStatus(state, item.id)}
            mark={item.id ? state.status.get(item.id) : undefined}
            compare={compare?.mode ?? null}
            compareWith={compare?.other ?? null}
            allShots={shots}
            ready={ready}
            onVersion={(v) => setMediaId(refOf(v))}
            onEditVersions={() => versionFixes.edit(shot)}
            onStatus={(s) => item.id && void project.add({ kind: "status", media: item.id, status: s })}
            onCompare={(mode, other) => setCompare(mode && other ? { mode, other, split: compare?.split ?? 0.5, opacity: compare?.opacity ?? 0.5, offset: compare?.offset ?? 0 } : null)}
            actions={
              <>
                {sending.button}
                <SessionControls live={live} links={linkSessions} />
                <button className="btn" data-testid="share" onClick={() => setDialog("share")}>
                  {shares.job && !shares.job.made && !shares.job.error ? `Sharing ${Math.round(shares.job.p * 100)}%` : "Share"}
                </button>
                {state.links.length > 0 && (
                  <button className="btn" data-testid="links" title="Links sent to clients" onClick={() => setDialog("links")}>
                    Client links
                  </button>
                )}
                <MoreMenu
                  backend={backend}
                  root={root}
                  project={project}
                  item={item}
                  shot={shot}
                  lists={lists}
                  frame={frame}
                  notes={notes}
                  activeNote={activeNote}
                  player={p}
                  still={media.still}
                  suite={suite}
                  flash={flash}
                  onEditVersions={() => versionFixes.edit(shot)}
                  onSendFiles={sending.open}
                  onMarkers={() => setDialog("markers")}
                  onOpenFolder={onOpenFolder}
                  onKeys={onKeys}
                  onSettings={onSettings}
                />
              </>
            }
          />
        ) : (
          <header className="top-bar">
            <span className="top-shot">{title}</span>
            <div className="top-actions">
              <button className="btn" onClick={onOpenFolder}>
                Projects…
              </button>
              <button className="btn" onClick={onSettings}>
                Settings…
              </button>
            </div>
          </header>
        )}
        {linkSessions.banner}
        {live.banner}
        {stage}
        {shot && item && meta && (
          <Transport
            state={pstate}
            isStill={meta.kind === "image"}
            drawing={drawing}
            color={prefs.penColor}
            width={prefs.penWidth}
            onPlay={() => p?.toggle()}
            onStep={(d) => void p?.step(d)}
            onLoopToggle={() => p?.setLooping(!p.state.looping)}
            onRate={(r) => p?.setRate(r)}
            onMute={() => {
              setPrefs({ muted: !prefs.muted });
              p?.setMuted(!prefs.muted);
            }}
            onTool={(t) => (drawing.setTool(t), t && p?.pause())}
            onColor={(c) => setPrefs({ penColor: c })}
            onWidth={(w) => setPrefs({ penWidth: w })}
            right={
              <>
              {compare && (
                <span className="compare-controls">
                  {compare.mode === "onion" && <input type="range" min={0} max={1} step={0.05} value={compare.opacity} onChange={(e) => setCompare({ ...compare, opacity: Number(e.target.value) })} title="Opacity" />}
                  <label title="Frame offset of the other version">
                    Offset
                    <input type="number" value={compare.offset} onChange={(e) => setCompare({ ...compare, offset: Number(e.target.value) || 0 })} onKeyDown={(e) => e.stopPropagation()} />
                  </label>
                </span>
              )}
              <ViewControls prefs={prefs} setPrefs={(x) => ("playAll" in x ? through.toggle() : setPrefs(x))} isStill={meta.kind === "image"} full={view.full} onFull={() => view.setFull(!view.full)} />
              </>
            }
          />
        )}
      </main>
      {prefs.showNotes ? (
        <NotesPanel
          ref={notesRef}
          item={item?.id ?? null}
          notes={notes}
          earlier={earlier}
          meta={meta}
          frame={frame}
          loop={pstate?.loop ?? null}
          me={me}
          team={team}
          myName={config.name}
          pendingStrokes={drawing.strokes.length}
          activeId={activeNote}
          canWrite={!!item?.id && !!meta}
          onSelect={selectNote}
          onOpenEarlier={openNote}
          onHold={() => p?.hold() ?? 0}
          onAdd={(t, r, at) => void saveNote(t, r, at)}
          onReply={(n, t) => void project.add({ kind: "reply", target: n.id, text: t })}
          onResolve={(n, r) => void project.add({ kind: r ? "resolve" : "reopen", target: n.id })}
          onEdit={(n, t) => void project.add({ kind: "edit", target: n.id, text: t })}
          onDelete={(n) => void project.add({ kind: "delete", target: n.id })}
          onClearStrokes={drawing.clear}
          onEditDrawing={drawing.open}
          changing={drawing.note}
          onSaveDrawing={() => void drawing.save()}
          onCancelDrawing={() => (drawing.reset(), drawing.setTool(null))}
          extra={(n) => suite.noteExtra(n, item, shot, p, media.still)}
          tools={
            <Menu testId="export" title="Export notes: PDF, frames, CSV or markers" label={<Download />}>
              {(close) => <ExportMenu backend={backend} project={project} open={lists.open} close={close} flash={flash} onMarkers={() => setDialog("markers")} />}
            </Menu>
          }
        />
      ) : (
        <div />
      )}
      {listsUi}
      {versionFixes.dialog}
      {dialog === "share" && item && (
        <ShareDialog
          backend={backend}
          project={project}
          shares={shares}
          config={config}
          onConfig={onConfig}
          item={item}
          shot={shot}
          open={open}
          onClose={() => setDialog(null)}
          flash={flash}
          onLive={linkSessions.start}
          onLinks={() => setDialog("links")}
          onPost={backend.native ? suite.postShare : undefined}
        />
      )}
      {dialog === "markers" && item && shot && <MarkersDialog backend={backend} project={project} shot={shot} item={item} open={open} prefs={prefs} setPrefs={setPrefs} onClose={() => setDialog(null)} flash={flash} />}
      {dialog === "links" && (
        <ClientLinks
          project={project}
          shares={shares}
          sessions={linkSessions}
          poster={poster}
          onOpen={(s, v) => (pick(s, v), setPrefs({ showNotes: true }), setDialog(null))}
          onNew={() => setDialog("share")}
          onClose={() => setDialog(null)}
          flash={flash}
        />
      )}
      {prefs.showList && <Resizer side="list" width={prefs.listWidth} def={PANEL.list.def} min={PANEL.list.min} max={Math.min(PANEL.list.max, winW - (prefs.showNotes ? prefs.notesWidth : 0) - STAGE_MIN)} onWidth={(w) => setPrefs({ listWidth: w })} />}
      {prefs.showNotes && <Resizer side="notes" width={prefs.notesWidth} def={PANEL.notes.def} min={PANEL.notes.min} max={Math.min(PANEL.notes.max, winW - (prefs.showList ? prefs.listWidth : 0) - STAGE_MIN)} onWidth={(w) => setPrefs({ notesWidth: w })} />}
      <SuitePicker suite={suite} />
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
