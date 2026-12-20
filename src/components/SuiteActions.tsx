import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Backend } from "../ipc";
import type { AppConfig, MediaItem, Shot, Stroke } from "../types";
import type { Project } from "./useProject";
import type { Note } from "../lib/state";
import type { ShareInfo } from "../lib/events";
import type { Player } from "../player/player";
import { frameImage } from "../lib/draw.js";
import { atriumChannels, cernoCard, cernoLink, limnVaults, locusBoards, noteName, type AtriumTarget, type CernoNote } from "../lib/pairing.js";
import { Dialog } from "./Dialog.js";

// Hand-offs to the rest of the suite, through Forme pairing on this computer
// (docs/forme-pairing.md): post to an Atrium channel, make a Limn card from a
// note, save a frame into a Locus board. Cerno never touches another app's
// data; it leaves a note (or, for Locus, adds an image file to the board's folder).

type Pick = { title: string; options: { id: string; label: string; detail?: string }[]; onPick: (id: string) => void } | null;

export interface Suite {
  pick: Pick;
  setPick: (p: Pick) => void;
  atrium(event: CernoNote["event"], o: { media?: MediaItem; shot?: Shot | null; frame?: number; url?: string; text?: string }): Promise<string | null>;
  limn(n: Note, item: MediaItem, shot: Shot | null, image: Uint8Array | null): Promise<string | null>;
  locus(name: string, image: Uint8Array): Promise<string | null>;
  noteExtra: (n: Note, item: MediaItem | null, shot: Shot | null, player: Player | null, still: HTMLImageElement | null) => React.ReactNode;
  postShare: (s: ShareInfo) => void;
  flash: (t: string) => void;
}

async function grab(player: Player | null, still: HTMLImageElement | null, frame: number, strokes: Stroke[]): Promise<Uint8Array | null> {
  const src = still ?? (player ? await player.exactFrame(frame) : null);
  return src ? frameImage(src, strokes, 1600) : null;
}

export function useSuite({ backend, project, config, flash }: { backend: Backend; project: Project; config: AppConfig; flash: (t: string) => void }): Suite {
  const [pick, setPick] = useState<Pick>(null);

  // Cerno's own card: the projects open on this computer (so Atrium can check notes and preview links).
  useEffect(() => {
    if (!project.file) return;
    void (async () => {
      const prev = await backend.pairingCard("cerno");
      await backend.writePairingCard(JSON.stringify(cernoCard(prev, { id: project.file!.id, name: project.file!.name, path: project.root }), null, 2));
    })().catch(() => {});
  }, [backend, project.file, project.root]);

  const choose = useCallback((title: string, options: { id: string; label: string; detail?: string }[]) => new Promise<string | null>((resolve) => {
    if (options.length === 1) return resolve(options[0].id);
    setPick({ title, options, onPick: (id) => (setPick(null), resolve(id || null)) });
  }), []);

  const atrium = useCallback(
    async (event: CernoNote["event"], o: { media?: MediaItem; shot?: Shot | null; frame?: number; url?: string; text?: string }) => {
      const targets = atriumChannels(await backend.pairingCard("atrium"));
      if (!targets.length) return "Open Atrium on this computer first, then try again.";
      const remembered = localStorage.getItem(`cerno:atrium:${project.file?.id}`);
      let target: AtriumTarget | undefined = targets.find((t) => `${t.workspace}/${t.channel}` === remembered);
      if (!target) {
        const id = await choose("Post to which Atrium channel?", targets.map((t) => ({ id: `${t.workspace}/${t.channel}`, label: `#${t.channelName}`, detail: t.workspaceName })));
        target = targets.find((t) => `${t.workspace}/${t.channel}` === id);
        if (!target) return null;
        localStorage.setItem(`cerno:atrium:${project.file?.id}`, `${target.workspace}/${target.channel}`);
      }
      const note: CernoNote = {
        format: 1,
        from: "cerno",
        project: project.file!.id,
        workspace: target.workspace,
        channel: target.channel,
        event,
        media: o.media?.id,
        frame: o.frame,
        url: o.url,
        link: o.media ? cernoLink(project.file!.id, o.media.id, o.frame) : undefined,
        by: { name: config.name, email: config.account?.email },
        at: Date.now()
      };
      await backend.leaveNote("atrium", JSON.stringify(note));
      return `Sent to #${target.channelName}`;
    },
    [backend, project.file, config, choose]
  );

  const limn = useCallback(
    async (n: Note, item: MediaItem, shot: Shot | null, image: Uint8Array | null) => {
      const vaults = limnVaults(await backend.pairingCard("limn"));
      if (!vaults.length) return "Open Limn on this computer first, then try again.";
      const id = await choose("Make the card in which Limn board?", vaults.map((v) => ({ id: v.id, label: v.name, detail: v.path })));
      const vault = vaults.find((v) => v.id === id);
      if (!vault) return null;
      const name = noteName();
      let imageFile: string | undefined;
      if (image) imageFile = await backend.writeInto("forme:files", `${name}.png`, image);
      const note = {
        format: 1,
        from: "cerno",
        event: "card",
        vault: vault.id,
        title: `${shot?.name ?? item.name} ${item.label}, frame ${n.frame + 1}: ${n.text.split("\n")[0].slice(0, 80) || "drawing"}`,
        text: n.text,
        image: imageFile ? imageFile.split(/[\\/]/).pop() : undefined,
        link: cernoLink(project.file!.id, item.id, n.frame),
        by: { name: config.name, email: config.account?.email },
        at: Date.now()
      };
      await backend.leaveNote("limn", JSON.stringify(note));
      return `Sent to Limn (${vault.name})`;
    },
    [backend, project.file, config, choose]
  );

  const locus = useCallback(
    async (fileName: string, image: Uint8Array) => {
      const boards = locusBoards(await backend.pairingCard("locus"));
      if (!boards.length) return "Open a board in Locus on this computer first, then try again.";
      const id = await choose("Save the frame to which Locus board?", boards.map((b) => ({ id: b.id, label: b.name, detail: b.path })));
      const board = boards.find((b) => b.id === id);
      if (!board) return null;
      await backend.writeInto(`${board.path}/From Cerno`, fileName, image);
      return `Saved to ${board.name} › From Cerno`;
    },
    [backend, choose]
  );

  const noteExtra = (n: Note, item: MediaItem | null, shot: Shot | null, player: Player | null, still: HTMLImageElement | null) =>
    item && backend.native ? (
      <button className="link" onClick={() => void (async () => flash((await limn(n, item, shot, await grab(player, still, n.frame, n.drawing))) ?? ""))()}>
        Limn card
      </button>
    ) : null;

  const postShare = (s: ShareInfo) => void atrium("share", { url: s.url, text: s.title }).then((r) => r && flash(r));

  return { pick, setPick, atrium, limn, locus, noteExtra, postShare, flash };
}

interface ActionsProps {
  suite: Suite;
  item: MediaItem;
  shot: Shot;
  frame: number;
  notes: Note[];
  activeNote: string | null;
  player: Player | null;
  still: HTMLImageElement | null;
  close: () => void;
  flash: (t: string) => void;
}

export function SuiteActions({ suite, item, shot, frame, notes, activeNote, player, still, close, flash }: ActionsProps) {
  const strokes = notes.find((n) => n.id === activeNote && n.frame === frame)?.drawing ?? notes.filter((n) => n.frame === frame).flatMap((n) => n.drawing);
  const run = (f: () => Promise<string | null>) => {
    close();
    void f().then((r) => r && flash(r));
  };
  return (
    <>
      <button className="menu-item" onClick={() => run(() => suite.atrium("link", { media: item, shot, frame }))}>
        Post this frame to Atrium…
      </button>
      <button
        className="menu-item"
        onClick={() =>
          run(async () => {
            const img = await grab(player, still, frame, strokes);
            return img ? suite.locus(`${shot.name} ${item.label} f${frame + 1}.png`, img) : "This frame isn't ready yet.";
          })
        }
      >
        Send frame to Locus…
      </button>
    </>
  );
}

export function SuitePicker({ suite }: { suite: Suite }) {
  if (!suite.pick) return null;
  const p = suite.pick;
  return createPortal(
    <Dialog title={p.title} onClose={() => p.onPick("")}>
      <div className="pick-list">
        {p.options.map((o) => (
          <button key={o.id} className="pick-row" onClick={() => p.onPick(o.id)}>
            <span>{o.label}</span>
            {o.detail && <span className="faint">{o.detail}</span>}
          </button>
        ))}
      </div>
    </Dialog>,
    document.body
  );
}
