import type { Backend } from "../ipc";
import type { RecentProject } from "../lib/folders";
import { RecentList } from "./RecentList.js";

export interface ProjectsProps {
  backend: Backend;
  recent: RecentProject[];
  /** The open project's folder. */
  current?: string | null;
  onPick: () => void;
  onOpen: (path: string) => void;
  onRecent: (recent: RecentProject[]) => void;
}

/** The projects opened on this computer, and a way to open another folder:
 *  on the first screen, and in the Projects dialog. */
export function Projects({ backend, recent, current, onPick, onOpen, onRecent }: ProjectsProps) {
  return (
    <>
      <div className="first-actions">
        <button className="btn is-primary" data-testid="open-folder" onClick={onPick}>
          Open a review folder…
        </button>
      </div>
      <RecentList
        title="Recent projects"
        recent={recent}
        current={current}
        look={(paths) => backend.recentProjects(paths)}
        onOpen={onOpen}
        onLocate={onPick}
        onRemove={(path) => onRecent(recent.filter((r) => r.path !== path))}
        onReveal={(path) => void backend.revealFolder(path)}
        onRename={async (path, name) => {
          const p = await backend.renameProject(path, name);
          onRecent(recent.map((r) => (r.path === path ? { ...r, name: p.name, id: p.id } : r)));
        }}
      />
    </>
  );
}
