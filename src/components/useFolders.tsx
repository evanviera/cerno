import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Backend } from "../ipc";
import type { AppConfig } from "../types";
import { newProject, parseProject, paths } from "../lib/folder.js";
import { addRecent, lookFor, type FolderCheck, type FolderProject, type FolderWords } from "../lib/folders.js";
import { parseCernoLink, projectPaths, type CernoLink } from "../lib/pairing.js";
import { Dialog } from "./Dialog.js";
import { Projects } from "./Projects.js";
import { SetupSheet } from "./SetupSheet.js";

const WORDS: FolderWords = {
  app: "Cerno",
  noun: "project",
  adds: "Setting it up adds a cerno-data folder for notes and review copies. Your files stay as they are."
};

export interface Folders {
  /** The open project's folder. */
  root: string | null;
  /** False until the last project has been looked at. */
  settled: boolean;
  problem: string | null;
  /** The shot a link asked for. */
  link: { media: string; frame: number } | null;
  open: (path: string) => void;
  pick: () => void;
  showProjects: () => void;
  dialogs: ReactNode;
}

/** Which project is open. Every way in (picking, a recent one, a link, the
 *  last one at launch) looks at the folder first: Cerno writes into a folder
 *  only after someone sets it up. */
export function useFolders(backend: Backend | null, config: AppConfig | null, saveConfig: (c: AppConfig) => void): Folders {
  const [root, setRoot] = useState<string | null>(null);
  const [settled, setSettled] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sheet, setSheet] = useState<FolderCheck | null>(null);
  const [projects, setProjects] = useState(false);
  const [link, setLink] = useState<Folders["link"]>(null);
  /** A link to a project that isn't here yet, and what went wrong finding it. */
  const [lost, setLost] = useState<{ to: CernoLink; error?: string } | null>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const turn = useRef(0);

  const enter = useCallback(
    (p: FolderProject) => {
      if (configRef.current) saveConfig({ ...configRef.current, recent: addRecent(configRef.current.recent, p) });
      setRoot(p.path);
      setProblem(null);
      setSheet(null);
      setProjects(false);
      setLost(null);
    },
    [saveConfig]
  );

  const open = useCallback(
    async (path: string) => {
      if (!backend) return;
      // Folders on a cloud drive answer slowly: only the last one asked for opens.
      const mine = ++turn.current;
      const check = await backend.checkFolder(path);
      if (mine !== turn.current) return;
      if (check.state === "ready") return enter(check.project);
      if (check.state === "missing") {
        const name = configRef.current?.recent.find((r) => r.path === path)?.name ?? check.project.name;
        setSheet(null);
        setProblem(`Can't find “${name}”. Check that its drive is connected and the folder is still synced.`);
        return;
      }
      setProblem(null);
      setSheet(check);
    },
    [backend, enter]
  );

  const pick = useCallback(async () => {
    const path = await backend?.pickFolder();
    if (path) await open(path);
  }, [backend, open]);

  // Back to the last project at launch.
  const named = !!config?.name;
  useEffect(() => {
    if (!backend || !configRef.current || settled) return;
    const last = named ? configRef.current.recent[0]?.path : undefined;
    void (last ? open(last) : Promise.resolve()).catch((e) => setProblem(String(e))).finally(() => setSettled(true));
  }, [backend, config, named, open, settled]);

  // cerno:// links: find the project's folder on this computer and jump to the frame.
  const openLink = useCallback(
    async (url: string) => {
      const to = parseCernoLink(url);
      if (!to || !backend || !configRef.current) return;
      turn.current += 1;
      const known = [...configRef.current.recent.map((r) => r.path), ...projectPaths(to.project, await backend.pairingCard("cerno"))];
      for (const path of new Set(known)) {
        const p = parseProject(await backend.readText(path, paths.project).catch(() => null));
        if (p?.id !== to.project) continue;
        enter({ path, name: p.name, id: p.id, by: p.createdBy ?? "" });
        setLink({ media: to.media, frame: to.frame });
        return;
      }
      setLost({ to });
    },
    [backend, enter]
  );

  useEffect(() => {
    if (!backend || !settled) return;
    void backend.takeLink().then((u) => u && void openLink(u));
    return backend.on("open-link", (u) => void openLink(String(u)));
  }, [backend, settled, openLink]);

  /** Pick the folder a link is for: the one chosen, or the project right above or below it. */
  const find = async (to: CernoLink) => {
    const path = await backend?.pickFolder();
    if (!backend || !path) return;
    const check = await backend.checkFolder(path);
    const p = [check.state === "ready" ? check.project : null, check.inside, ...check.below].find((x) => x?.id === to.project);
    if (!p) return setLost({ to, error: `“${check.project.name}” isn't the folder this link is for.` });
    enter(p);
    setLink({ media: to.media, frame: to.frame });
  };

  const setUp = async (check: FolderCheck, name: string) => {
    if (!backend || !configRef.current) return;
    const { path } = check.project;
    const p = newProject(name, configRef.current.name);
    try {
      await backend.writeText(path, paths.project, JSON.stringify(p, null, 2));
    } catch (e) {
      // A teammate's may have synced in while the sheet was open: that one wins.
      if ((await backend.checkFolder(path)).state !== "ready") throw e;
    }
    await open(path);
  };

  const dialogs = (
    <>
      {projects && backend && config && (
        <Dialog title="Projects" onClose={() => setProjects(false)} testId="projects">
          {problem && <p className="folder-error" role="alert">{problem}</p>}
          <Projects backend={backend} recent={config.recent} current={root} onPick={() => void pick()} onOpen={(p) => (p === root ? setProjects(false) : void open(p))} onRecent={(recent) => saveConfig({ ...config, recent })} />
        </Dialog>
      )}
      {lost && (
        <Dialog title="That project isn't here yet" onClose={() => setLost(null)} testId="lost-link">
          <p>{lookFor(lost.to.hint, WORDS)}</p>
          {lost.error && <p className="folder-error" role="alert">{lost.error}</p>}
          <div className="dialog-actions">
            <button className="btn" onClick={() => setLost(null)}>
              Not now
            </button>
            <button className="btn is-primary" onClick={() => void find(lost.to)}>
              Find the folder…
            </button>
          </div>
        </Dialog>
      )}
      {sheet && (
        <SetupSheet
          key={sheet.project.path}
          check={sheet}
          words={WORDS}
          primary="btn is-primary"
          onOpen={(path) => void open(path)}
          onSetUp={(name) => setUp(sheet, name)}
          onPick={() => void pick()}
          onRetry={() => void open(sheet.project.path)}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  );

  const showProjects = useCallback(() => {
    setProblem(null);
    setProjects(true);
  }, []);

  return { root, settled, problem, link, open: (p) => void open(p), pick: () => void pick(), showProjects, dialogs };
}
