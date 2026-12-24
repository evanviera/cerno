import { useEffect, type ReactNode } from "react";
import { dataName, sayGot } from "../lib/delivery.js";
import { fileUrl } from "../lib/share.js";
import { sealedSource } from "../lib/sealedSource.js";
import { fileSize } from "../lib/reviewable.js";
import { DeliveryRow } from "./DeliveryRow.js";
import { saveCopy } from "./download.js";
import { dirOf, hereAlready, keptFile, markSaved, room, wasSaved } from "./kept.js";
import { bytesHere, chunksOf } from "./transfer.js";
import { useTransfer } from "./useTransfer.js";

export interface DeliveryProps {
  service: string;
  id: string;
  sealKey: Uint8Array;
  n: number;
  name: string;
  size: number;
  detail: string;
  primary: boolean;
  /** Files downloading on this page now. */
  active: Set<number>;
  children?: ReactNode;
}

/** One file of a delivery: download, carry on, save. */
export function DeliveryFile({ service, id, sealKey, n, name, size, detail, primary, active, children }: DeliveryProps) {
  const file = dataName(n);
  const t = useTransfer(n, size, active);
  const { state, done, setState, setDone, setError } = t;

  // What's here from last time.
  useEffect(() => {
    let dead = false;
    void hereAlready(id, file).then((h) => {
      if (dead || !h || h.marks.length !== chunksOf(size)) return;
      const have = bytesHere(h.marks, size);
      setDone(have);
      if (have === size && wasSaved(id, file)) setState("saved");
    });
    return () => {
      dead = true;
    };
  }, [id, file, size, setDone, setState]);

  const saved = () => {
    setState("saved");
    if (markSaved(id, file)) void sayGot(service, id).catch(() => {});
  };

  /** Hand the finished file to the browser's downloads. */
  const save = async () => {
    try {
      const kept = await keptFile(id, file);
      const a = document.createElement("a");
      // As plain bytes, so the browser saves it rather than showing it.
      a.href = URL.createObjectURL(new Blob([kept], { type: "application/octet-stream" }));
      a.download = name;
      a.click();
      saved();
    } catch {
      setState("idle");
      setDone(0);
      setError("Your browser cleared the download away. Start it again.");
    }
  };

  /** No room for the browser to keep it: straight to a file the person picks, which can't carry on after the page closes. */
  const straight = async () => {
    const src = await sealedSource(fileUrl(service, id, file), sealKey, file);
    const ok = await saveCopy(src, name, "application/octet-stream", (p) => setDone(Math.round(p * size)));
    t.finish();
    if (ok) saved();
    else setState("idle");
  };

  const start = async () => {
    setError(null);
    if (done === size && size) return save();
    t.begin();
    const free = await room();
    const picker = "showSaveFilePicker" in window;
    if ((free !== null && free < size - done) || !navigator.storage?.getDirectory) {
      if (picker || size < 512 * 1024 ** 2) return straight().catch((e: unknown) => t.fail(e instanceof Error ? e.message : String(e)));
      return t.fail(`Your browser has room for ${fileSize(free ?? 0)}, and this needs ${fileSize(size)}. Free up some space, or open the link in Chrome or Edge. Private windows have less room.`);
    }
    void navigator.storage.persist?.().catch(() => {});
    t.run({ url: new URL(fileUrl(service, id, file), location.href).href, key: sealKey, name: file, size, dir: dirOf(id) }, () => void save());
  };

  return (
    <DeliveryRow
      name={name}
      detail={detail}
      size={size}
      t={t}
      primary={primary}
      label={state === "saved" ? "Save again" : done === size ? "Save" : done > 0 ? "Carry on" : "Download"}
      onStart={() => void start()}
      onPause={t.pause}
      saved="All of it arrived, and every piece was checked. Look in your downloads."
    >
      {children}
    </DeliveryRow>
  );
}
