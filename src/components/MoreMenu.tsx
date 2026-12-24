import type { Backend } from "../ipc";
import type { MediaItem, Shot } from "../types";
import type { Note, ReviewList } from "../lib/state";
import type { Player } from "../player/player";
import type { Project } from "./useProject";
import { hint } from "../lib/keymap.js";
import { Menu } from "./TopBar.js";
import { ExportMenu } from "./ExportMenu.js";
import { SuiteActions, type Suite } from "./SuiteActions.js";

// The top bar's "⋯" menu: lists, exports, the other Forme apps, the original, settings.

interface Props {
  backend: Backend;
  root: string;
  project: Project;
  item: MediaItem;
  shot: Shot;
  list: ReviewList | null;
  frame: number;
  notes: Note[];
  activeNote: string | null;
  player: Player | null;
  still: HTMLImageElement | null;
  suite: Suite;
  flash: (t: string) => void;
  onEditVersions: () => void;
  onNewList: () => void;
  onSendFiles: () => void;
  onOpenFolder: () => void;
  onKeys: () => void;
  onSettings: () => void;
}

export function MoreMenu({ backend, root, project, item, shot, list, frame, notes, activeNote, player, still, suite, flash, onEditVersions, onNewList, onSendFiles, onOpenFolder, onKeys, onSettings }: Props) {
  const { state } = project;
  return (
    <Menu label="⋯" testId="more">
      {(close) => (
        <>
          {state.lists.length > 0 && <div className="menu-note">Add {item.label} to a list</div>}
          {state.lists.map((l) => (
            <button
              key={l.id}
              className="menu-item"
              onClick={() => {
                if (!l.items.includes(item.id))
                  void project.add({
                    kind: "list",
                    list: {
                      id: l.id,
                      name: l.name,
                      items: [...l.items, item.id]
                    }
                  });
                flash(`Added to ${l.name}`);
                close();
              }}
            >
              {l.items.includes(item.id) ? "✓ " : ""}
              {l.name}
            </button>
          ))}
          <button className="menu-item" onClick={() => (onNewList(), close())}>
            New review list…
          </button>
          <button className="menu-item" onClick={() => (onEditVersions(), close())}>
            Edit versions…
          </button>
          <div className="menu-sep" />
          <ExportMenu backend={backend} project={project} list={list} close={close} flash={flash} />
          <SuiteActions suite={suite} item={item} shot={shot} frame={frame} notes={notes} activeNote={activeNote} player={player} still={still} close={close} flash={flash} />
          {backend.native && (
            <button className="menu-item" onClick={() => (void backend.openOriginal(root, item.paths[0]), close())}>
              Open the original
            </button>
          )}
          <div className="menu-sep" />
          <button className="menu-item" data-testid="send-files" onClick={() => (onSendFiles(), close())}>
            Send files to a client…
          </button>
          <button className="menu-item" onClick={() => (onOpenFolder(), close())}>
            Open another folder…
          </button>
          <button className="menu-item" onClick={() => (onKeys(), close())}>
            Keyboard shortcuts <kbd>{hint("help")}</kbd>
          </button>
          <button className="menu-item" onClick={() => (onSettings(), close())}>
            Settings…
          </button>
        </>
      )}
    </Menu>
  );
}
