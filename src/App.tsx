import { useCallback, useEffect, useState } from "react";
import type { Backend } from "./ipc";
import { getBackend } from "./ipc.js";
import type { AppConfig } from "./types";
import { applyLook, loadPrefs, savePrefs, type Prefs } from "./lib/prefs.js";
import { folderName, parseProject, paths } from "./lib/folder.js";
import { parseCernoLink, projectPaths } from "./lib/pairing.js";
import { ProjectScreen } from "./components/ProjectScreen.js";
import { FirstRun } from "./components/FirstRun.js";
import { Settings } from "./components/Settings.js";
import { Shortcuts } from "./components/Shortcuts.js";
import { Dialog } from "./components/Dialog.js";
import { useSending } from "./components/useSending.js";
import { UpdateBar } from "./components/UpdateBar.js";

export default function App() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [settings, setSettings] = useState(false);
  const [keys, setKeys] = useState(false);
  /** A link came in for a review folder that isn't on this computer. */
  const [lost, setLost] = useState(false);
  const [link, setLink] = useState<{ media: string; frame: number } | null>(null);

  useEffect(() => {
    void (async () => {
      const b = await getBackend();
      setBackend(b);
      setSecret(await b.deviceSecret());
      setConfig(await b.loadConfig());
    })();
  }, []);

  useEffect(() => applyLook(prefs), [prefs]);

  const setPrefs = useCallback((p: Partial<Prefs>) => {
    setPrefsState((prev) => {
      const next = { ...prev, ...p };
      savePrefs(next);
      return next;
    });
  }, []);

  const saveConfig = useCallback(
    (c: AppConfig) => {
      setConfig(c);
      void backend?.saveConfig(c);
    },
    [backend]
  );

  const open = useCallback(
    (path: string) => {
      if (!config) return;
      saveConfig({ ...config, recent: [{ path, name: folderName(path) }, ...config.recent.filter((r) => r.path !== path)].slice(0, 12) });
    },
    [config, saveConfig]
  );

  const pick = useCallback(async () => {
    const path = await backend?.pickFolder();
    if (path) open(path);
  }, [backend, open]);

  // cerno:// links: find the project's folder on this computer and jump to the frame.
  const openLink = useCallback(
    async (url: string) => {
      const l = parseCernoLink(url);
      if (!l || !backend || !config) return;
      const known = [...config.recent.map((r) => r.path), ...projectPaths(l.project, await backend.pairingCard("cerno"))];
      for (const path of new Set(known)) {
        const p = parseProject(await backend.readText(path, paths.project).catch(() => null));
        if (p?.id === l.project) {
          open(path);
          setLink({ media: l.media, frame: l.frame });
          return;
        }
      }
      setLost(true);
    },
    [backend, config, open]
  );

  useEffect(() => {
    if (!backend || !config) return;
    void backend.takeLink().then((u) => u && void openLink(u));
    return backend.on("open-link", (u) => void openLink(String(u)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, !!config]);

  const sending = useSending({ backend, config, root: config?.recent[0]?.path ?? null, onConfig: saveConfig });
  const { open: sendFiles } = sending;

  useEffect(() => {
    if (!backend) return;
    return backend.on("menu", (cmd) => {
      if (cmd === "open-folder") void pick();
      if (cmd === "send-files") sendFiles();
      if (cmd === "settings") setSettings(true);
      if (cmd === "shortcuts") setKeys(true);
    });
  }, [backend, pick, sendFiles]);

  if (!backend || !config || !secret) return <div className="boot" />;

  const root = config.recent[0]?.path ?? null;
  return (
    <>
      {!config.name || !root ? (
        <FirstRun
          name={config.name}
          recent={config.recent}
          onName={(name) => saveConfig({ ...config, name })}
          onPick={() => void pick()}
          onOpen={open}
        />
      ) : (
        <ProjectScreen
          key={root}
          backend={backend}
          root={root}
          secret={secret}
          config={config}
          prefs={prefs}
          setPrefs={setPrefs}
          onSettings={() => setSettings(true)}
          onKeys={() => setKeys(true)}
          onOpenFolder={() => void pick()}
          sending={sending}
          onConfig={saveConfig}
          link={link}
        />
      )}
      {settings && <Settings config={config} prefs={prefs} onConfig={saveConfig} onPrefs={setPrefs} onClose={() => setSettings(false)} />}
      {keys && <Shortcuts onClose={() => setKeys(false)} />}
      {lost && (
        <Dialog title="That review folder isn't here yet" onClose={() => setLost(false)}>
          <p>The link opens a shot in a folder Cerno hasn't opened on this computer. Open the shared folder once, then use the link again.</p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => setLost(false)}>
              Not now
            </button>
            <button className="btn is-primary" onClick={() => (setLost(false), void pick())}>
              Open folder…
            </button>
          </div>
        </Dialog>
      )}
      {sending.dialog}
      <UpdateBar backend={backend} />
    </>
  );
}
