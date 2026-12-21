import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Backend } from "../ipc";
import type { AppConfig, MediaItem, Shot, Stroke } from "../types";
import type { Command } from "../lib/keymap";
import type { Note, ReviewList } from "../lib/state";
import type { Prefs } from "../lib/prefs";
import { useProject } from "./useProject.js";
import { useMedia, type MediaLoader } from "../player/useMedia.js";
import type { PlayerState } from "../player/player";
import { statusOf } from "../lib/state.js";
import { latest, findMedia } from "../lib/shots.js";
import { markRead, readMarks } from "../lib/prefs.js";
import { folderName } from "../lib/folder.js";
import { ShotList } from "./ShotList.js";
import { TopBar, Menu } from "./TopBar.js";
import { Viewer, type CompareMode } from "./Viewer.js";
import { Transport } from "./Transport.js";
import { NotesPanel, type NotesPanelHandle } from "./NotesPanel.js";
import type { Tool } from "./DrawLayer";
import { useReviewKeys } from "./useReviewKeys.js";
import { runPlayback } from "./playbackKeys.js";
import { Shortcuts } from "./Shortcuts.js";
import { ListDialog } from "./ListDialog.js";
import { ExportMenu } from "./ExportMenu.js";
import { useLive } from "./useLive.js";
import { serviceUrl } from "../lib/live.js";
import { SessionControls } from "./SessionControls.js";
import { ShareDialog } from "./ShareDialog.js";
import { useShares } from "./useShares.js";
import { useSuite, SuiteActions, SuitePicker } from "./SuiteActions.js";

interface Props {
  backend: Backend;
  root: string;
  secret: string;
  config: AppConfig;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  onSettings: () => void;
  onOpenFolder: () => void;
  onConfig: (c: AppConfig) => void;
  link: { media: string; frame: number } | null;
}

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

export function ProjectScreen({ backend, root, secret, config, prefs, setPrefs, onSettings, onOpenFolder, onConfig, link }: Props) {
  const project = useProject(backend, root, secret, config.name);
  const { shots, metas, state, me } = project;
  const [shotKey, setShotKey] = useState<string | null>(null);
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [list, setList] = useState<ReviewList | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const [pending, setPending] = useState<Stroke[]>([]);
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const [compare, setCompare] = useState<{ mode: CompareMode; other: string; split: number; opacity: number; offset: number } | null>(null);
  const [pstate, setPstate] = useState<PlayerState | null>(null);
  const [dialog, setDialog] = useState<null | "keys" | "list" | "share">(null);
  const [toast, setToast] = useState<string | null>(null);
  const [liveKey, setLiveKey] = useState<{ key: string; title: string } | null>(null);
  const notesRef = useRef<NotesPanelHandle>(null);
  const jRate = useRef(1);

  const shot: Shot | null = useMemo(() => shots.find((s) => s.key === shotKey) ?? shots[0] ?? null, [shots, shotKey]);
  const item: MediaItem | null = useMemo(() => (shot ? shot.versions.find((v) => v.id && v.id === mediaId) ?? latest(shot) : null), [shot, mediaId]);
  const meta = item?.id ? metas[item.id] ?? null : null;

  // Open a cerno:// link once the shots are known.
  useEffect(() => {
    if (!link) return;
    const hit = findMedia(shots, link.media);
    if (hit) {
      setShotKey(hit.shot.key);
      setMediaId(hit.item.id);
    }
  }, [link, shots]);

  const loader: MediaLoader | null = useMemo(
    () => (item?.id && meta ? { key: item.id, meta, bytes: (f) => backend.readMedia(root, item.id, f), source: (f) => backend.mediaSource(root, item.id, f), streamUrl: (f) => backend.mediaUrl(root, item.id, f), imageUrl: async (f) => backend.mediaUrl(root, item.id, f) } : null),
    [backend, root, item?.id, meta]
  );
  const media = useMedia(loader);
  const otherItem = compare ? shot?.versions.find((v) => v.id === compare.other) ?? null : null;
  const otherMeta = otherItem ? metas[otherItem.id] ?? null : null;
  const otherLoader: MediaLoader | null = useMemo(
    () => (otherItem && otherMeta ? { key: `cmp:${otherItem.id}`, meta: { ...otherMeta, hasAudio: false }, bytes: (f) => backend.readMedia(root, otherItem.id, f), source: (f) => backend.mediaSource(root, otherItem.id, f), imageUrl: async (f) => backend.mediaUrl(root, otherItem.id, f), maxFrames: 36, lean: true } : null),
    [backend, root, otherItem?.id, otherMeta]
  );
  const otherMedia = useMedia(otherLoader);

  useEffect(() => {
    if (!media.player) {
      setPstate(null);
      return;
    }
    media.player.setMuted(prefs.muted);
    return media.player.subscribe(setPstate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.player]);

  useEffect(() => {
    if (link && media.player && item?.id === link.media) void media.player.seek(link.frame);
  }, [link, media.player, item?.id]);

  const frame = pstate?.frame ?? 0;
  const notes = useMemo(() => (item?.id ? state.notes.get(item.id) ?? [] : []), [state, item?.id]);
  const earlier = useMemo(() => {
    if (!prefs.carryNotes || !shot || !item) return [];
    return shot.versions
      .filter((v) => v.id && v.version < item.version)
      .reverse()
      .map((v) => ({ label: v.label, notes: (state.notes.get(v.id) ?? []).filter((n) => !n.resolved) }));
  }, [prefs.carryNotes, shot, item, state]);

  // Seen these notes.
  useEffect(() => {
    if (!item?.id || !notes.length) return;
    markRead(item.id, Math.max(...notes.map((n) => Math.max(n.at, ...n.replies.map((r) => r.at)))));
  }, [item?.id, notes]);
  const marks = useMemo(() => readMarks(), [state, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const unread = useCallback(
    (v: MediaItem) => {
      const list = v.id ? state.notes.get(v.id) : undefined;
      if (!list) return false;
      const newest = Math.max(0, ...list.filter((n) => n.by !== me).flatMap((n) => [n.at, ...n.replies.filter((r) => r.by !== me).map((r) => r.at)]));
      return newest > (marks[v.id] ?? 0);
    },
    [state, me, marks]
  );

  const live = useLive({
    roomKey: liveKey?.key ?? project.file?.live ?? null,
    service: serviceUrl(config.serviceUrl),
    name: config.name,
    app: "desktop",
    player: media.player,
    media: item?.id || null,
    shot: shot?.key ?? null,
    fps: media.player?.fps ?? 24,
    pstate,
    onFollow: (s, m) => {
      const hit = findMedia(shots, m);
      setShotKey(hit?.shot.key ?? s);
      setMediaId(m);
    }
  });
  const flash = (t: string) => {
    setToast(t);
    window.setTimeout(() => setToast((c) => (c === t ? null : c)), 2600);
  };
  const shares = useShares({ backend, project, config });
  const suite = useSuite({ backend, project, config, flash });

  // Stable, with ready/poster/newList below, so the shot list doesn't re-render with every frame.
  const pick = useCallback((s: Shot, v?: MediaItem) => {
    setShotKey(s.key);
    setMediaId(v?.id ?? null);
    setPending([]);
    setActiveNote(null);
    setCompare(null);
  }, []);

  const saveNote = async (text: string, range: boolean) => {
    if (!item?.id) return;
    const loop = pstate?.loop;
    const e = await project.add({ kind: "note", media: item.id, frame: range && loop ? loop.in : frame, frameEnd: range && loop ? loop.out : undefined, text, drawing: pending.length ? pending : undefined });
    setPending([]);
    setTool((t) => (t === "pointer" ? t : null));
    setActiveNote(e.id);
    live.clearLive();
  };

  const selectNote = (n: Note) => {
    setActiveNote(n.id);
    if (n.media !== item?.id) return;
    media.player?.pause();
    void media.player?.seek(n.frame);
  };

  const versions = shot?.versions.filter((v) => v.id) ?? [];
  const vIndex = versions.findIndex((v) => v.id === item?.id);
  const shotIndex = shot ? shots.indexOf(shot) : -1;
  const p = media.player;

  useReviewKeys((c: Command) => {
    if (runPlayback(c, p, frame, jRate)) return;
    switch (c) {
      case "mute":
        setPrefs({ muted: !prefs.muted });
        p?.setMuted(!prefs.muted);
        break;
      case "prevVersion":
        if (vIndex > 0) setMediaId(versions[vIndex - 1].id);
        break;
      case "nextVersion":
        if (vIndex >= 0 && vIndex < versions.length - 1) setMediaId(versions[vIndex + 1].id);
        break;
      case "prevShot":
        if (shotIndex > 0) pick(shots[shotIndex - 1]);
        break;
      case "nextShot":
        if (shotIndex >= 0 && shotIndex < shots.length - 1) pick(shots[shotIndex + 1]);
        break;
      case "prevNote":
      case "nextNote": {
        const sorted = [...notes].sort((a, b) => a.frame - b.frame);
        const next = c === "nextNote" ? sorted.find((n) => n.frame > frame) : [...sorted].reverse().find((n) => n.frame < frame);
        if (next) selectNote(next);
        break;
      }
      case "draw":
        setTool((t) => (t && t !== "pointer" ? null : "pen"));
        p?.pause();
        break;
      case "note":
        p?.pause();
        notesRef.current?.focus();
        setPrefs({ showNotes: true });
        break;
      case "undoStroke":
        setPending((s) => s.slice(0, -1));
        break;
      case "approve":
        if (item?.id) void project.add({ kind: "status", media: item.id, status: "approved" }).then(() => flash(`${item.label} approved`));
        break;
      case "compare":
        if (compare) setCompare(null);
        else if (versions.length > 1) setCompare({ mode: "wipe", other: versions[vIndex > 0 ? vIndex - 1 : 1].id, split: 0.5, opacity: 0.5, offset: 0 });
        break;
      case "toggleNotes":
        setPrefs({ showNotes: !prefs.showNotes });
        break;
      case "toggleList":
        setPrefs({ showList: !prefs.showList });
        break;
      case "help":
        setDialog("keys");
        break;
    }
  });

  const ready = useCallback((id: string) => !!metas[id], [metas]);
  const poster = useCallback((v: MediaItem) => (v.id && metas[v.id] ? backend.mediaUrl(root, v.id, "poster.jpg") : null), [metas, backend, root]);
  const newList = useCallback(() => setDialog("list"), []);
  const progress = item?.id ? project.progress[item.id] : undefined;
  const title = project.file?.name ?? folderName(root);

  let stage: React.ReactNode;
  if (!shot || !item) {
    stage = <div className="stage-empty">{project.loading ? "Reading the folder…" : "Drop movies, stills or image sequences into this folder to review them."}</div>;
  } else if (!meta || !media.key) {
    stage = (
      <div className="stage-empty" data-testid="stage-wait">
        {item.kind === "sequence" && !progress ? (
          <div className="seq-ask">
            <p>
              <b>{item.name}</b> is an image sequence of {item.paths.length} frames. What frame rate should it play at?
            </p>
            <div className="row">
              {([[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1]] as [number, number][]).map((f) => (
                <button key={f.join("/")} className="btn" onClick={() => void project.makeSequence(item.id, f)}>
                  {f[1] === 1 ? f[0] : (f[0] / f[1]).toFixed(3)}
                </button>
              ))}
            </div>
          </div>
        ) : progress?.state === "making" ? (
          <>Preparing a review copy… {Math.round((progress.pct ?? 0) * 100)}%</>
        ) : progress?.state === "failed" ? (
          <div className="seq-ask">
            <p>Couldn't prepare this file. {progress.error}</p>
            <div className="row">
              <button className="btn" onClick={() => void project.retry(item)}>
                Try again
              </button>
            </div>
          </div>
        ) : item.paths[0] in project.downloads ? (
          <>Downloading from the cloud… {Math.round((project.downloads[item.paths[0]] ?? 0) * 100)}%</>
        ) : !item.local ? (
          <div className="seq-ask">
            <p>This file is online only on this computer, and nobody has prepared it yet. Its review copy appears here once someone who has the file opens this folder, or you can download it and prepare it here.</p>
            <div className="row">
              <button className="btn is-primary" data-testid="download" onClick={() => void project.download(item)}>
                Download and prepare ({sizeLabel(item.size)})
              </button>
            </div>
          </div>
        ) : progress?.state === "claimed" ? (
          <>Being prepared on {progress.by ?? "another computer"}…</>
        ) : (
          <>Waiting for the review copy…</>
        )}
      </div>
    );
  } else {
    stage = (
      <Viewer
        media={media}
        meta={meta}
        state={pstate}
        notes={notes}
        activeNote={activeNote}
        pending={pending}
        tool={tool}
        color={prefs.penColor}
        width={prefs.penWidth}
        hold={prefs.hold}
        ghost={prefs.ghost}
        strip={meta.kind !== "image" ? backend.mediaUrl(root, item.id, "strip.jpg") : null}
        compare={compare && otherItem ? { mode: compare.mode, media: otherMedia, label: otherItem.label, mainLabel: item.label, offset: compare.offset, split: compare.split, opacity: compare.opacity } : null}
        live={live.overlay}
        onStroke={(s) => {
          setPending((list) => [...list, s]);
          live.clearLive();
        }}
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
    <div className="project" style={{ gridTemplateColumns: `${prefs.showList ? `${prefs.listWidth}px` : "0"} 1fr ${prefs.showNotes ? `${prefs.notesWidth}px` : "0"}` }}>
      {prefs.showList ? (
        <ShotList
          title={title}
          shots={shots}
          state={state}
          progress={project.progress}
          ready={ready}
          poster={poster}
          unread={unread}
          current={shot?.key ?? null}
          list={list}
          onPick={pick}
          onPickList={setList}
          onNewList={newList}
        />
      ) : (
        <div />
      )}
      <main className="main">
        {shot && item ? (
          <TopBar
            shot={shot}
            item={item}
            status={item.id ? statusOf(state, item.id) : "review"}
            mark={item.id ? state.status.get(item.id) : undefined}
            compare={compare?.mode ?? null}
            compareWith={compare?.other ?? null}
            onVersion={(v) => {
              setMediaId(v.id);
              setPending([]);
            }}
            onStatus={(s) => item.id && void project.add({ kind: "status", media: item.id, status: s })}
            onCompare={(mode, other) => setCompare(mode && other ? { mode, other, split: compare?.split ?? 0.5, opacity: compare?.opacity ?? 0.5, offset: compare?.offset ?? 0 } : null)}
            actions={
              <>
                <SessionControls live={live} />
                <button className="btn" data-testid="share" onClick={() => setDialog("share")}>
                  Share
                </button>
                <Menu label="⋯" testId="more">
                  {(close) => (
                    <>
                      {state.lists.length > 0 && <div className="menu-note">Add {item.label} to a list</div>}
                      {state.lists.map((l) => (
                        <button
                          key={l.id}
                          className="menu-item"
                          onClick={() => {
                            if (!l.items.includes(item.id)) void project.add({ kind: "list", list: { id: l.id, name: l.name, items: [...l.items, item.id] } });
                            flash(`Added to ${l.name}`);
                            close();
                          }}
                        >
                          {l.items.includes(item.id) ? "✓ " : ""}
                          {l.name}
                        </button>
                      ))}
                      <button className="menu-item" onClick={() => (setDialog("list"), close())}>
                        New review list…
                      </button>
                      <div className="menu-sep" />
                      <ExportMenu backend={backend} project={project} list={list} close={close} flash={flash} />
                      <SuiteActions suite={suite} item={item} shot={shot} frame={frame} notes={notes} activeNote={activeNote} player={p} still={media.still} close={close} flash={flash} />
                      {backend.native && (
                        <button className="menu-item" onClick={() => (void backend.openOriginal(root, item.paths[0]), close())}>
                          Open the original
                        </button>
                      )}
                      <div className="menu-sep" />
                      <button className="menu-item" onClick={() => (onOpenFolder(), close())}>
                        Open another folder…
                      </button>
                      <button className="menu-item" onClick={() => (setDialog("keys"), close())}>
                        Keyboard shortcuts <kbd>?</kbd>
                      </button>
                      <button className="menu-item" onClick={() => (onSettings(), close())}>
                        Settings…
                      </button>
                    </>
                  )}
                </Menu>
              </>
            }
          />
        ) : (
          <header className="top-bar">
            <span className="top-shot">{title}</span>
            <div className="top-actions">
              <button className="btn" onClick={onOpenFolder}>
                Open another folder…
              </button>
              <button className="btn" onClick={onSettings}>
                Settings…
              </button>
            </div>
          </header>
        )}
        {liveKey && (
          <div className="live-banner is-client">
            Live room: client link "{liveKey.title}"
            <button className="link" onClick={() => setLiveKey(null)}>
              Back to the team room
            </button>
          </div>
        )}
        {live.banner}
        {stage}
        {shot && item && meta && (
          <Transport
            state={pstate}
            isStill={meta.kind === "image"}
            tool={tool}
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
            onTool={(t) => {
              setTool(t);
              if (t) p?.pause();
            }}
            onColor={(c) => setPrefs({ penColor: c })}
            onWidth={(w) => setPrefs({ penWidth: w })}
            onUndo={() => setPending((s) => s.slice(0, -1))}
            canUndo={pending.length > 0}
            right={
              compare && (
                <span className="compare-controls">
                  {compare.mode === "onion" && <input type="range" min={0} max={1} step={0.05} value={compare.opacity} onChange={(e) => setCompare({ ...compare, opacity: Number(e.target.value) })} title="Opacity" />}
                  <label title="Frame offset of the other version">
                    Offset
                    <input type="number" value={compare.offset} onChange={(e) => setCompare({ ...compare, offset: Number(e.target.value) || 0 })} onKeyDown={(e) => e.stopPropagation()} />
                  </label>
                </span>
              )
            }
          />
        )}
      </main>
      {prefs.showNotes ? (
        <NotesPanel
          ref={notesRef}
          notes={notes}
          earlier={earlier}
          meta={meta}
          frame={frame}
          loop={pstate?.loop ?? null}
          me={me}
          pendingStrokes={pending.length}
          activeId={activeNote}
          canWrite={!!item?.id && !!meta}
          onSelect={selectNote}
          onAdd={(t, r) => void saveNote(t, r)}
          onReply={(n, t) => void project.add({ kind: "reply", target: n.id, text: t })}
          onResolve={(n, r) => void project.add({ kind: r ? "resolve" : "reopen", target: n.id })}
          onEdit={(n, t) => void project.add({ kind: "edit", target: n.id, text: t })}
          onDelete={(n) => void project.add({ kind: "delete", target: n.id })}
          onClearStrokes={() => setPending([])}
          extra={(n) => suite.noteExtra(n, item, shot, p, media.still)}
        />
      ) : (
        <div />
      )}
      {dialog === "keys" && <Shortcuts onClose={() => setDialog(null)} />}
      {dialog === "list" && (
        <ListDialog
          onClose={() => setDialog(null)}
          onSave={(name) => {
            const id = `list_${Math.random().toString(36).slice(2, 10)}`;
            void project.add({ kind: "list", list: { id, name, items: item?.id ? [item.id] : [] } });
            setDialog(null);
            flash(`Made ${name}`);
          }}
        />
      )}
      {dialog === "share" && item && (
        <ShareDialog
          backend={backend}
          project={project}
          shares={shares}
          config={config}
          onConfig={onConfig}
          item={item}
          shot={shot}
          list={list}
          onClose={() => setDialog(null)}
          flash={flash}
          onLive={(s) => {
            setLiveKey({ key: s.key, title: s.title });
            flash(`Live on "${s.title}". Start a session from Session, and the client can join.`);
          }}
          onPost={backend.native ? suite.postShare : undefined}
        />
      )}
      <SuitePicker suite={suite} />
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
