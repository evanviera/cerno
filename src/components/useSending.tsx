import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Backend } from "../ipc";
import type { AppConfig } from "../types";
import { Sender, type SenderState } from "../lib/sender.js";
import { SendDialog } from "./SendDialog.js";

export interface SendingFiles {
  open(): void;
  /** For the top bar, while something's on its way or just got there. */
  button: ReactNode;
  dialog: ReactNode;
}

const NOTHING: SenderState = { list: [], now: null };
const quiet = () => () => {};

/** Sending files to clients. It belongs to the app, not a project: it goes on whatever folder is open. */
export function useSending({ backend, config, root, onConfig }: { backend: Backend | null; config: AppConfig | null; root: string | null; onConfig: (c: AppConfig) => void }): SendingFiles {
  const sender = useMemo(() => (backend ? new Sender(backend) : null), [backend]);
  const state = useSyncExternalStore(sender?.subscribe ?? quiet, () => sender?.state ?? NOTHING);
  const [shown, setShown] = useState(false);
  /** Finished or failed while the dialog was closed. */
  const [news, setNews] = useState<string | null>(null);

  // Carry on with what was being sent when Cerno last closed.
  useEffect(() => void sender?.run(), [sender]);

  const sendingId = state.now?.id;
  useEffect(() => {
    if (!sendingId) return;
    return () => {
      const d = sender?.state.list.find((x) => x.id === sendingId);
      if (d && d.state !== "sending") setNews(d.state === "ready" ? "Files sent" : "Couldn't send files");
    };
  }, [sender, sendingId]);

  const open = useCallback(() => {
    setNews(null);
    setShown(true);
  }, []);
  const label = state.now ? (state.now.waiting ? "Sending: no connection" : `Sending ${Math.floor((state.now.sent / state.now.size) * 100)}%`) : shown ? null : news;
  return {
    open,
    button: label ? (
      <button className="btn" data-testid="sending" onClick={open}>
        {label}
      </button>
    ) : null,
    dialog:
      shown && sender && backend && config ? (
        <SendDialog
          backend={backend}
          sender={sender}
          state={state}
          config={config}
          root={root}
          onConfig={onConfig}
          onClose={() => {
            setNews(null);
            setShown(false);
          }}
        />
      ) : null
  };
}
