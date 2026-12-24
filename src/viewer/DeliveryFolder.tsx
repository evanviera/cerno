import { useEffect, useRef, useState } from "react";
import { dataName, sayGot, shownName } from "../lib/delivery.js";
import { fileUrl } from "../lib/share.js";
import { safePath } from "../lib/unzip.js";
import { DeliveryFile, type DeliveryProps } from "./DeliveryFile.js";
import { DeliveryRow } from "./DeliveryRow.js";
import { dirOf, forgetFolder, hereAlready, keepFolder, keptFolder, markSaved, wasSaved, type KeptFolder } from "./kept.js";
import { useTransfer } from "./useTransfer.js";

type Picker = (o: { id: string; mode: "readwrite"; startIn: "downloads" }) => Promise<FileSystemDirectoryHandle>;
type Asks = FileSystemDirectoryHandle & { requestPermission?(o: { mode: "readwrite" }): Promise<PermissionState>; keys(): AsyncIterable<string> };
const picker = () => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
const named = (e: unknown, name: string) => e instanceof DOMException && e.name === name;

/** A new folder in `where`, never one that's there already. */
async function newFolder(where: FileSystemDirectoryHandle, name: string): Promise<FileSystemDirectoryHandle> {
  for (let n = 1; ; n += 1) {
    const free = n === 1 ? name : `${name} (${n})`;
    try {
      await where.getDirectoryHandle(free);
    } catch (e) {
      if (named(e, "NotFoundError")) return where.getDirectoryHandle(free, { create: true });
      if (!named(e, "TypeMismatchError")) throw e;
    }
  }
}

interface Props extends DeliveryProps {
  files: number;
  expires: number;
}

/** A folder of a delivery. Where the browser can write into a folder (Chrome, Edge), it does; elsewhere, and if the client prefers, it's a zip. */
export function DeliveryFolder(props: Props) {
  const [zip, setZip] = useState<boolean | null>(picker() ? null : true);
  const { id, n } = props;
  // A zip that was on its way last time carries on as one.
  useEffect(() => {
    if (zip === null) void Promise.all([keptFolder(id, dataName(n)), hereAlready(id, dataName(n))]).then(([folder, file]) => setZip(!folder && !!file));
  }, [zip, id, n]);
  if (zip === null) return null;
  if (!zip) return <Straight {...props} onZip={() => setZip(true)} />;
  return (
    <DeliveryFile {...props}>
      {picker() && (
        <button className="link small" onClick={() => setZip(false)}>
          Save it to a folder instead
        </button>
      )}
    </DeliveryFile>
  );
}

function Straight({ service, id, sealKey, n, name, size, detail, primary, active, files, expires, onZip }: Props & { onZip: () => void }) {
  const file = dataName(n);
  const t = useTransfer(n, size, active);
  const { state, done, setState, setDone, setError } = t;
  const kept = useRef<KeptFolder | null>(null);
  const [where, setWhere] = useState("");
  /** Begun before: it goes on in the same folder. */
  const [begun, setBegun] = useState(false);

  useEffect(() => {
    let dead = false;
    void keptFolder(id, file).then((k) => {
      if (dead || !k) return;
      kept.current = k;
      setWhere(k.top.name);
      setBegun(true);
      setDone(k.bytes);
      if (k.done?.every(Boolean) && wasSaved(id, file)) setState("saved");
    });
    return () => {
      dead = true;
    };
  }, [id, file, setDone, setState]);

  const choose = async (): Promise<KeptFolder | null> => {
    let parent: FileSystemDirectoryHandle;
    try {
      parent = await picker()!.call(window, { id: "cerno", mode: "readwrite", startIn: "downloads" });
    } catch (e) {
      if (named(e, "AbortError")) return null;
      throw e;
    }
    const k = { top: await newFolder(parent, safePath(shownName(name, files))[0]), done: null, bytes: 0, expires };
    await keepFolder(id, file, k).catch(() => {});
    setDone(0);
    return k;
  };

  /** The folder from last time, if it's still there and the browser may still write to it. */
  const again = async (k: KeptFolder): Promise<KeptFolder | null> => {
    const top = k.top as Asks;
    if (top.requestPermission && (await top.requestPermission({ mode: "readwrite" })) !== "granted") {
      setError(`Your browser needs your OK to carry on saving to “${top.name}”.`);
      return null;
    }
    try {
      for await (const _ of top.keys()) break;
    } catch {
      await forgetFolder(id, file);
      kept.current = null;
      setBegun(false);
      setDone(0);
      setError(`“${top.name}” isn't where it was. Choose a folder to start again.`);
      return null;
    }
    // What's in place may have been noted since this page opened.
    return (await keptFolder(id, file)) ?? k;
  };

  const start = async () => {
    setError(null);
    try {
      const k = kept.current && state !== "saved" ? await again(kept.current) : await choose();
      if (!k) return;
      kept.current = k;
      setWhere(k.top.name);
      setBegun(true);
      void navigator.storage.persist?.().catch(() => {});
      t.begin();
      t.run({ url: new URL(fileUrl(service, id, file), location.href).href, key: sealKey, name: file, size, dir: dirOf(id), folder: { id, kept: k } }, () => {
        setDone(size);
        setState("saved");
        if (markSaved(id, file)) void sayGot(service, id).catch(() => {});
      });
    } catch (e) {
      t.fail(e instanceof Error ? e.message : String(e));
    }
  };

  const fresh = state === "idle" && !begun;
  return (
    <DeliveryRow
      name={shownName(name, files)}
      detail={detail}
      size={size}
      t={t}
      primary={primary}
      label={state === "saved" ? "Save again…" : begun ? "Carry on" : "Save to a folder…"}
      onStart={() => void start()}
      onPause={t.stop}
      saved={`${files === 1 ? "The file" : `All ${files.toLocaleString()} files`} arrived, and every piece was checked. Look in “${where}”.`}
    >
      {fresh && (
        <p className="muted small">
          Choose where it goes, and a new folder is made there. Nothing to unzip.{" "}
          <button className="link" data-testid="as-zip" onClick={onZip}>
            Download a zip instead
          </button>
        </p>
      )}
    </DeliveryRow>
  );
}
