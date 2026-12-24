import { useCallback, useEffect, useState } from "react";
import type { Backend } from "./ipc";
import { getBackend } from "./ipc.js";
import type { AppConfig } from "./types";
import { applyLook, loadPrefs, savePrefs, type Prefs } from "./lib/prefs.js";
import { ProjectScreen } from "./components/ProjectScreen.js";
import { FirstRun } from "./components/FirstRun.js";
import { Settings } from "./components/Settings.js";
import { Shortcuts } from "./components/Shortcuts.js";
import { useSending } from "./components/useSending.js";
import { useFolders } from "./components/useFolders.js";
import { UpdateBar } from "./components/UpdateBar.js";

export default function App() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [settings, setSettings] = useState(false);
  const [keys, setKeys] = useState(false);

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

  const folders = useFolders(backend, config, saveConfig);
  const { pick, showProjects } = folders;

  const sending = useSending({ backend, config, root: folders.root, onConfig: saveConfig });
  const { open: sendFiles } = sending;

  useEffect(() => {
    if (!backend) return;
    return backend.on("menu", (cmd) => {
      if (cmd === "open-folder") pick();
      if (cmd === "projects") showProjects();
      if (cmd === "send-files") sendFiles();
      if (cmd === "settings") setSettings(true);
      if (cmd === "shortcuts") setKeys(true);
    });
  }, [backend, pick, showProjects, sendFiles]);

  if (!backend || !config || !secret || !folders.settled) return <div className="boot" />;

  const { root } = folders;
  return (
    <>
      {!config.name || !root ? (
        <FirstRun
          name={config.name}
          problem={folders.problem}
          backend={backend}
          recent={config.recent}
          onName={(name) => saveConfig({ ...config, name })}
          onPick={pick}
          onOpen={folders.open}
          onRecent={(recent) => saveConfig({ ...config, recent })}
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
          onOpenFolder={showProjects}
          sending={sending}
          onConfig={saveConfig}
          link={folders.link}
        />
      )}
      {settings && <Settings config={config} prefs={prefs} onConfig={saveConfig} onPrefs={setPrefs} onClose={() => setSettings(false)} />}
      {keys && <Shortcuts onClose={() => setKeys(false)} />}
      {folders.dialogs}
      {sending.dialog}
      <UpdateBar backend={backend} />
    </>
  );
}
