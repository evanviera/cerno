import { useCallback, useEffect, useRef, useState } from "react";
import { dataName, sayGot } from "../lib/delivery.js";
import { fileUrl } from "../lib/share.js";
import { sealedSource } from "../lib/sealedSource.js";
import { Eta, etaLabel, fileSize } from "../lib/reviewable.js";
import { saveCopy } from "./download.js";
import { dirOf, hereAlready, keptFile, markSaved, room, wasSaved } from "./kept.js";
import { bytesHere, chunksOf } from "./transfer.js";
import type { Order, Report } from "./transferWorker";

type State = "idle" | "going" | "saved";

interface Props {
  service: string;
  id: string;
  sealKey: Uint8Array;
  n: number;
  name: string;
  size: number;
  primary: boolean;
  /** Files downloading on this page now. */
  active: Set<number>;
}

/** Keep the computer awake while something downloads, where the browser lets us. */
let awake: { release(): Promise<void> } | null = null;
async function stayAwake(on: boolean) {
  try {
    if (on && !awake) awake = await (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen") ?? null;
    else if (!on) {
      await awake?.release();
      awake = null;
    }
  } catch {
    // not allowed just now
  }
}

/** One file of a delivery: download, carry on, save. */
export function DeliveryFile({ service, id, sealKey, n, name, size, primary, active }: Props) {
  const file = dataName(n);
  const [state, setState] = useState<State>("idle");
  const [done, setDone] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<number>();
  const worker = useRef<Worker | null>(null);
  const eta = useRef(new Eta());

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
  }, [id, file, size]);

  const finish = useCallback(() => {
    active.delete(n);
    if (!active.size) void stayAwake(false);
    worker.current?.terminate();
    worker.current = null;
    setWaiting(false);
  }, [active, n]);
  useEffect(() => finish, [finish]);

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
    finish();
    if (ok) saved();
    else setState("idle");
  };

  const start = async () => {
    setError(null);
    if (done === size && size) return save();
    setState("going");
    active.add(n);
    void stayAwake(true);
    const free = await room();
    const picker = "showSaveFilePicker" in window;
    const fail = (message: string) => {
      finish();
      setState("idle");
      setError(message);
    };
    if ((free !== null && free < size - done) || !navigator.storage?.getDirectory) {
      if (picker || size < 512 * 1024 ** 2) return straight().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
      return fail(`Your browser has room for ${fileSize(free ?? 0)}, and this needs ${fileSize(size)}. Free up some space, or open the link in Chrome or Edge. Private windows have less room.`);
    }
    void navigator.storage.persist?.().catch(() => {});
    eta.current.forget(file);
    const w = (worker.current = new Worker(new URL("./transferWorker.ts", import.meta.url), { type: "module" }));
    w.onerror = () => fail("This browser couldn't start the download. Try a current Chrome, Edge, Safari or Firefox.");
    w.onmessage = (e: MessageEvent<Report>) => {
      const r = e.data;
      if (r.t === "progress") {
        setDone(r.done);
        setLeft(eta.current.update(file, r.done / size, Date.now()));
      } else if (r.t === "waiting") setWaiting(r.on);
      else if (r.t === "error") fail(r.message);
      else {
        finish();
        void save();
      }
    };
    const order: Order = { url: new URL(fileUrl(service, id, file), location.href).href, key: sealKey, name: file, size, dir: dirOf(id) };
    w.postMessage(order);
  };

  const pause = () => {
    finish();
    setState("idle");
  };

  const partly = done > 0 && done < size;
  return (
    <div className="delivery-file" data-testid="delivery-file" data-state={state}>
      <div className="delivery-row">
        <span className="delivery-name" title={name}>
          {name}
        </span>
        <span className="faint">{fileSize(size)}</span>
        {state === "going" ? (
          <button className="btn" onClick={pause}>
            Pause
          </button>
        ) : (
          <button className={`btn ${primary && state === "idle" ? "is-primary" : ""}`} data-testid="download" onClick={() => void start()}>
            {state === "saved" ? "Save again" : done === size ? "Save" : partly ? "Carry on" : "Download"}
          </button>
        )}
      </div>
      {(state === "going" || (partly && state === "idle")) && (
        <div className="progress">
          <div style={{ width: `${(done / size) * 100}%` }} />
          <span data-testid="download-progress">
            {waiting ? "No connection. It carries on when you're back online." : `${done ? fileSize(done) : "0 MB"} of ${fileSize(size)}${state === "going" && etaLabel(left) ? `, ${etaLabel(left)}` : ""}`}
          </span>
        </div>
      )}
      {state === "saved" && (
        <p className="muted small" data-testid="saved">
          All of it arrived, and every piece was checked. Look in your downloads.
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
