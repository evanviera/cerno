import { useEffect, useState } from "react";
import type { Backend } from "../ipc";
import type { AppConfig, PickedFile } from "../types";
import type { Account } from "../lib/account";
import type { Delivery, Sender, SenderState } from "../lib/sender";
import { cantSend, plainUrl, shownName } from "../lib/delivery.js";
import { serviceUrl } from "../lib/live.js";
import { etaLabel, fileSize } from "../lib/reviewable.js";
import { Dialog } from "./Dialog.js";
import { SignIn } from "./ShareDialog.js";

interface Props {
  backend: Backend;
  sender: Sender;
  state: SenderState;
  config: AppConfig;
  root: string | null;
  onConfig: (c: AppConfig) => void;
  onClose: () => void;
}

const GB = 1024 ** 3;
const day = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });

/** Send files to a client: pick them, get a link. Below, what this computer sent. */
export function SendDialog({ backend, sender, state, config, root, onConfig, onClose }: Props) {
  const service = serviceUrl(config.serviceUrl);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [days, setDays] = useState(14);
  const [password, setPassword] = useState("");
  const [plain, setPlain] = useState(false);
  const [limits, setLimits] = useState<{ signIn: boolean; most: number }>({ signIn: false, most: 20 * GB });
  /** Choosing a folder, and looking through what's in it. */
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    void sender.refresh();
    fetch(`${service}/api/config`)
      .then((r) => r.json() as Promise<{ signIn?: boolean; maxLink?: number }>)
      .then((c) => setLimits({ signIn: c.signIn !== false, most: c.maxLink ?? 20 * GB }))
      .catch(() => setLimits((l) => ({ ...l, signIn: true })));
  }, [sender, service]);

  const pick = async (folder: boolean) => {
    setError(null);
    setLooking(folder);
    try {
      const got = await (folder ? backend.pickFolders(root) : backend.pickFiles(root));
      setFiles((f) => [...f.filter((x) => !got.some((g) => g.path === x.path)), ...got]);
    } catch (e) {
      setError(String(e));
    } finally {
      setLooking(false);
    }
  };
  const total = files.reduce((t, f) => t + f.size, 0);
  const wont = cantSend(files, limits.most);
  const offline = files.filter((f) => !f.local).length;
  const name = title.trim() || (files.length === 1 ? shownName(files[0].name, files[0].files) : `${files.length} ${files.some((f) => f.files !== undefined) ? "items" : "files"}`);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await sender.send(service, { title: name, from: config.name, note: note.trim(), files, days, password: plain ? "" : password, plain }, (config.account as Account | undefined) ?? null);
      setFiles([]);
      setTitle("");
      setNote("");
      setPassword("");
      setPlain(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const copy = async (url: string) => {
    await navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(url);
    window.setTimeout(() => setCopied((c) => (c === url ? null : c)), 2000);
  };
  const remove = (d: Delivery) => {
    setError(null);
    sender.remove(d.id).catch(() => setError("Couldn't take that link down: there's no connection. It still works for now."));
  };

  return (
    <Dialog title="Send files to a client" onClose={onClose} testId="send-dialog">
      {limits.signIn && !config.account ? (
        <SignIn backend={backend} config={config} onConfig={onConfig} />
      ) : (
        <div className="share-form">
          {!files.length ? (
            <>
              <p className="muted">Give a client a link to download files, like a finished master or a folder of frames. There's nothing to review. If their download is interrupted, it carries on where it stopped.</p>
              <div className="send-pick">
                <button className={`btn ${state.list.length ? "" : "is-primary"}`} data-testid="pick-files" onClick={() => void pick(false)}>
                  Choose files…
                </button>
                <button className="btn" data-testid="pick-folder" disabled={looking} onClick={() => void pick(true)}>
                  {looking ? "Looking inside…" : "Choose a folder…"}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="send-files">
                {files.map((f) => (
                  <div key={f.path} className="share-row">
                    <span className="share-title" title={f.path}>
                      {shownName(f.name, f.files)}
                    </span>
                    <span className="faint">{f.files === undefined ? fileSize(f.size) : `${f.files.toLocaleString()} ${f.files === 1 ? "file" : "files"}, ${fileSize(f.size)}`}</span>
                    <button className="link" onClick={() => setFiles((all) => all.filter((x) => x !== f))}>
                      Remove
                    </button>
                  </div>
                ))}
                <div className="send-pick">
                  <button className="link" onClick={() => void pick(false)}>
                    Add files…
                  </button>
                  <button className="link" data-testid="add-folder" disabled={looking} onClick={() => void pick(true)}>
                    {looking ? "Looking inside…" : "Add a folder…"}
                  </button>
                </div>
              </div>
              <label className="field-label">Title the client sees</label>
              <input className="field" value={title} placeholder={name} onChange={(e) => setTitle(e.target.value)} />
              <label className="field-label">Note (optional)</label>
              <textarea className="field" rows={2} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
              <div className="field-row">
                <div>
                  <label className="field-label">Link works for</label>
                  <select className="field" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                    {[3, 7, 14, 30].map((d) => (
                      <option key={d} value={d}>
                        {d} days
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">Password (optional)</label>
                  <input className="field" type="password" value={plain ? "" : password} disabled={plain} placeholder="None" onChange={(e) => setPassword(e.target.value)} />
                </div>
              </div>
              <label className="check">
                <input type="checkbox" data-testid="plain" checked={plain} onChange={(e) => setPlain(e.target.checked)} /> Allow download tools
              </label>
              <p className="muted small">
                {plain
                  ? "Also makes a plain link that download managers can use. The files aren't sealed: they can be read on the service until the link ends, by anyone with the link."
                  : "Files are sealed before they leave this computer, so only someone with the link can open them."}{" "}
                {offline > 0 && "Some of this is online only, and downloads here first."}
              </p>
              {wont && <p className="error">{wont}</p>}
              <div className="dialog-actions">
                <button className="btn" onClick={() => setFiles([])}>
                  Cancel
                </button>
                <button className="btn is-primary" data-testid="send" disabled={busy || !!wont} onClick={() => void send()}>
                  Send {fileSize(total)}
                </button>
              </div>
            </>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      )}
      {state.list.length > 0 && (
        <div className="share-list" data-testid="sent-list">
          <div className="field-label">Sent from this computer</div>
          {state.list.map((d) => {
            const now = state.now?.id === d.id ? state.now : null;
            return (
              <div key={d.id} className="sent" data-testid="sent" data-state={d.state}>
                <div className="share-row">
                  <span className="share-title" title={d.files.map((f) => shownName(f.name, f.folder)).join("\n")}>
                    {d.title}
                  </span>
                  {d.state === "ready" && (
                    <button className="link" data-testid="copy-delivery" data-url={d.url} onClick={() => void copy(d.url)}>
                      {copied === d.url ? "Copied" : "Copy link"}
                    </button>
                  )}
                  <button className="link" onClick={() => remove(d)}>
                    {d.state === "ready" ? "Take down" : d.state === "sending" ? "Stop" : "Dismiss"}
                  </button>
                </div>
                {d.state === "sending" && (
                  <div className="progress">
                    <div style={{ width: `${now ? (now.sent / now.size) * 100 : 0}%` }} />
                    <span>{!now ? "Next in line" : now.waiting ? "No connection. It carries on when there is one." : `${fileSize(now.sent)} of ${fileSize(now.size)}${etaLabel(now.left) ? `, ${etaLabel(now.left)}` : ""}`}</span>
                  </div>
                )}
                {d.state === "failed" && <p className="error">{d.error}</p>}
                {d.state === "ready" && (
                  <p className="muted small">
                    Works until {day(d.expires)}.{" "}
                    {d.plain ? "Downloads aren't counted for plain links." : d.got ? `Downloaded in full ${d.got.count === 1 ? "once" : `${d.got.count} times`}, last ${day(d.got.last)}.` : "Not downloaded in full yet."}
                  </p>
                )}
                {d.state === "ready" &&
                  d.plain &&
                  d.files.map((f, n) => {
                    const url = plainUrl(d.service, d.id, n, f.name);
                    return (
                      <div key={n} className="share-row is-sub">
                        <span className="share-title faint">Plain link: {f.name}</span>
                        <button className="link" data-testid="copy-plain" data-url={url} onClick={() => void copy(url)}>
                          {copied === url ? "Copied" : "Copy"}
                        </button>
                      </div>
                    );
                  })}
              </div>
            );
          })}
          {state.now && <p className="muted small">You can close this and keep working. If Cerno closes, it carries on the next time it opens, within a day.</p>}
        </div>
      )}
    </Dialog>
  );
}
