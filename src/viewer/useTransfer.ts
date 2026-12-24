import { useCallback, useEffect, useRef, useState } from "react";
import { Eta } from "../lib/reviewable.js";
import type { Order, Report } from "./transferWorker";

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

export type TransferState = "idle" | "going" | "saved";

/** One download on the page: its worker, how far it is, and what went wrong. */
export function useTransfer(n: number, size: number, active: Set<number>) {
  const [state, setState] = useState<TransferState>("idle");
  const [done, setDone] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<number>();
  const worker = useRef<Worker | null>(null);
  const eta = useRef(new Eta());

  /** Mark it as going, before the worker starts. */
  const begin = useCallback(() => {
    setError(null);
    setLeft(undefined);
    setState("going");
    active.add(n);
    void stayAwake(true);
  }, [active, n]);
  const finish = useCallback(() => {
    active.delete(n);
    if (!active.size) void stayAwake(false);
    worker.current?.terminate();
    worker.current = null;
    setWaiting(false);
  }, [active, n]);
  useEffect(() => finish, [finish]);

  const fail = useCallback(
    (message: string) => {
      finish();
      setState("idle");
      setError(message);
    },
    [finish]
  );
  const pause = () => {
    finish();
    setState("idle");
  };
  /** Pause once the worker has put things away. */
  const stop = () => (worker.current ? worker.current.postMessage("stop") : pause());

  const run = (order: Order, onDone: () => void) => {
    eta.current.forget(order.name);
    const w = (worker.current = new Worker(new URL("./transferWorker.ts", import.meta.url), { type: "module" }));
    w.onerror = () => fail("This browser couldn't start the download. Try a current Chrome, Edge, Safari or Firefox.");
    w.onmessage = (e: MessageEvent<Report>) => {
      const r = e.data;
      if (r.t === "progress") {
        setDone(r.done);
        setLeft(eta.current.update(order.name, r.done / size, Date.now()));
      } else if (r.t === "waiting") setWaiting(r.on);
      else if (r.t === "error") fail(r.message);
      else if (r.t === "stopped") pause();
      else {
        finish();
        onDone();
      }
    };
    w.postMessage(order);
  };

  return { state, setState, done, setDone, waiting, left, error, setError, begin, finish, fail, pause, stop, run };
}

export type Transfer = ReturnType<typeof useTransfer>;
