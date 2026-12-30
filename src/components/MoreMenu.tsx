import type { Backend } from "../ipc";
import type { MediaItem, Shot } from "../types";
import type { Note } from "../lib/state";
import type { Lists } from "./useLists";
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
  lists: Lists;
  frame: number;
  notes: Note[];
  activeNote: string | null;
  player: Player | null;
  still: HTMLImageElement | null;
  suite: Suite;
  flash: (t: string) => void;
  onEditVersions: () => void;
  onSendFiles: () => void;
  onMarkers: () => void;
  onOpenFolder: () => void;
  onKeys: () => void;
  onSettings: () => void;
}

export function MoreMenu({ backend, root, project, item, shot, lists, frame, notes, activeNote, player, still, suite, flash, onEditVersions, onSendFiles, onMarkers, onOpenFolder, onKeys, onSettings }: Props) {
  const { all, act } = lists;
  return (
    <Menu label="⋯" testId="more">
      {(close) => (
        <>
          <div className="menu-note">
            Add {item.label} to a review list <kbd>{hint("addToList")}</kbd>
          </div>
          <div className="menu-scroll">
            {all.map((l) => {
              const on = act.has(l, [item]);
              return (
                <button key={l.id} className="menu-item" aria-pressed={on} onClick={() => (act.toggle(l, [item]), close())}>
                  <span className="menu-check">{on ? "✓" : ""}</span>
                  <span className="menu-grow">{l.name}</span>
                </button>
              );
            })}
          </div>
          <button className="menu-item" onClick={() => (act.startNew([item]), close())}>
            <span className="menu-check">+</span> New list…
          </button>
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => (onEditVersions(), close())}>
            Edit versions…
          </button>
          <div className="menu-sep" />
          <ExportMenu backend={backend} project={project} open={lists.open} close={close} flash={flash} onMarkers={onMarkers} />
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
            Projects…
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
