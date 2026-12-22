import { useCallback, useEffect, useState } from "react";
import type { Backend } from "./ipc";
import { getBackend } from "./ipc.js";
import type { AppConfig } from "./types";
import { applyLook, loadPrefs, savePrefs, type Prefs } from "./lib/prefs.js";
import { folderName, parseProject, paths } from "./lib/folder.js";
import { parseCernoLink } from "./lib/pairing.js";
import { ProjectScreen } from "./components/ProjectScreen.js";
import { FirstRun } from "./components/FirstRun.js";
import { Settings } from "./components/Settings.js";
import { Shortcuts } from "./components/Shortcuts.js";
import { UpdateBar } from "./components/UpdateBar.js";

export default function App() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [settings, setSettings] = useState(false);
  const [keys, setKeys] = useState(false);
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

  // cerno:// links: find the project among recent folders and jump to the frame.
  const openLink = useCallback(
    async (url: string) => {
      const l = parseCernoLink(url);
      if (!l || !backend || !config) return;
      for (const r of config.recent) {
        const p = parseProject(await backend.readText(r.path, paths.project));
        if (p?.id === l.project) {
          open(r.path);
          setLink({ media: l.media, frame: l.frame });
          return;
        }
      }
    },
    [backend, config, open]
  );

  useEffect(() => {
    if (!backend || !config) return;
    void backend.takeLink().then((u) => u && void openLink(u));
    return backend.on("open-link", (u) => void openLink(String(u)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, !!config]);

  useEffect(() => {
    if (!backend) return;
    return backend.on("menu", (cmd) => {
      if (cmd === "open-folder") void pick();
      if (cmd === "settings") setSettings(true);
      if (cmd === "shortcuts") setKeys(true);
    });
  }, [backend, pick]);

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
          onConfig={saveConfig}
          link={link}
        />
      )}
      {settings && <Settings config={config} prefs={prefs} onConfig={saveConfig} onPrefs={setPrefs} onClose={() => setSettings(false)} />}
      {keys && <Shortcuts onClose={() => setKeys(false)} />}
      <UpdateBar backend={backend} />
    </>
  );
}
