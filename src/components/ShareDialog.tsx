import { useEffect, useState } from "react";
import type { Backend } from "../ipc";
import type { AppConfig, MediaItem, Shot } from "../types";
import type { Project } from "./useProject";
import type { Shares } from "./useShares";
import type { ReviewList } from "../lib/state";
import type { ShareInfo } from "../lib/events";
import { finishSignIn, normalizeEmail, startSignIn } from "../lib/account.js";
import { sizeLabel } from "../lib/reviewable.js";
import { Dialog } from "./Dialog.js";

interface Props {
  backend: Backend;
  project: Project;
  shares: Shares;
  config: AppConfig;
  onConfig: (c: AppConfig) => void;
  item: MediaItem;
  shot: Shot | null;
  list: ReviewList | null;
  onClose: () => void;
  flash: (t: string) => void;
  onLive?: (s: ShareInfo) => void;
  onPost?: (s: ShareInfo) => void;
}

export function SignIn({ backend, config, onConfig }: Pick<Props, "backend" | "config" | "onConfig">) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    // Borrow the email you signed in to Atrium with, when Atrium is on this computer.
    void backend.pairingCard("atrium").then((t) => {
      try {
        const card = JSON.parse(t ?? "{}") as { workspaces?: { email?: string }[] };
        const e = card.workspaces?.find((w) => w.email)?.email;
        if (e) setEmail((v) => v || e);
      } catch {
        // no card
      }
    });
  }, [backend]);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="share-signin">
      <p className="muted">Links are made by people on your team, so the first time, confirm your email. It's the same sign-in as Atrium.</p>
      <input className="field" placeholder="you@studio.com" value={email} disabled={sent} onChange={(e) => setEmail(e.target.value)} />
      {sent && <input className="field" placeholder="Code from the email" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />}
      {error && <p className="error">{error}</p>}
      <div className="dialog-actions">
        {!sent ? (
          <button className="btn is-primary" disabled={busy || !normalizeEmail(email)} onClick={() => void run(async () => (await startSignIn(normalizeEmail(email)!), setSent(true)))}>
            Send code
          </button>
        ) : (
          <button
            className="btn is-primary"
            disabled={busy || code.trim().length < 4}
            onClick={() =>
              void run(async () => {
                const account = await finishSignIn(email, code, await backend.deviceSecret());
                onConfig({ ...config, account });
              })
            }
          >
            Confirm
          </button>
        )}
      </div>
    </div>
  );
}

export function ShareDialog({ backend, project, shares, config, onConfig, item, shot, list, onClose, flash, onLive, onPost }: Props) {
  const [what, setWhat] = useState<"version" | "shot" | "list">(list ? "list" : "version");
  const [title, setTitle] = useState(list ? list.name : `${shot?.name ?? item.name} ${item.label}`);
  const [days, setDays] = useState(14);
  const [password, setPassword] = useState("");
  const [downloads, setDownloads] = useState(false);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [storage, setStorage] = useState<{ used: number; cap: number } | null>(null);
  const [size, setSize] = useState<number | null>(null);
  const { job } = shares;
  const made = job?.made ?? null;
  const busy = !!job && !job.made && !job.error;
  // A finished link is shown once, then the dialog starts afresh.
  const close = () => {
    shares.dismiss();
    onClose();
  };

  useEffect(() => {
    void shares.needsSignIn().then(setSignIn);
  }, [shares, config.account]);

  const items = (() => {
    const all = project.shots.flatMap((s) => s.versions);
    if (what === "list" && list) return all.filter((v) => list.items.includes(v.id));
    if (what === "shot" && shot) return shot.versions.filter((v) => v.id);
    return [item];
  })().filter((v) => project.metas[v.id]);

  const { sizeOf, storage: askStorage } = shares;
  const ids = items.map((v) => v.id).join();
  useEffect(() => {
    let dead = false;
    setSize(null);
    void sizeOf(items).then((n) => !dead && setSize(n));
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizeOf, ids]);
  // Again after a link is made or taken down.
  const links = shares.list.length;
  useEffect(() => {
    let dead = false;
    void askStorage().then((s) => !dead && setStorage(s));
    return () => {
      dead = true;
    };
  }, [askStorage, links]);
  const room = storage ? storage.cap - storage.used : Infinity;

  const make = () => shares.make({ title: title.trim() || "Review", items, days, password, downloads, includeNotes });

  const copy = async (url: string) => {
    await navigator.clipboard?.writeText(url).catch(() => {});
    flash("Link copied");
  };

  return (
    <Dialog title="Share with a client" onClose={close} testId="share-dialog">
      {signIn && !job ? (
        <SignIn backend={backend} config={config} onConfig={onConfig} />
      ) : made ? (
        <div className="share-made">
          <p className="muted">Anyone with this link can watch, draw and leave notes in their browser{made.password ? " once they type the password" : ""}. It stops working on {new Date(made.expires).toLocaleDateString([], { month: "long", day: "numeric" })}.</p>
          <div className="link-row">
            <input className="field" readOnly value={made.url} data-testid="share-url" onFocus={(e) => e.target.select()} />
            <button className="btn is-primary" onClick={() => void copy(made.url)}>
              Copy link
            </button>
          </div>
          <div className="dialog-actions is-left">
            {onLive && (
              <button className="btn" onClick={() => (onLive(made), close())}>
                Start a session on this link
              </button>
            )}
            {onPost && (
              <button className="btn" onClick={() => onPost(made)}>
                Post to Atrium
              </button>
            )}
          </div>
        </div>
      ) : busy ? (
        <div className="share-busy" data-testid="share-busy">
          <p>
            Making the link for <b>{job.title}</b>
          </p>
          <div className="progress">
            <div style={{ width: `${Math.round(job.p * 100)}%` }} />
            <span>{job.what}</span>
          </div>
          <p className="muted small">You can close this and keep working. The Share button shows how far along it is. Keep Cerno open until it's done.</p>
          <div className="dialog-actions">
            <button className="btn" onClick={shares.stop}>
              Stop
            </button>
            <button className="btn is-primary" onClick={close}>
              Keep working
            </button>
          </div>
        </div>
      ) : (
        <div className="share-form">
          <label className="field-label">What to send</label>
          <div className="seg is-wide">
            <button className={what === "version" ? "is-on" : ""} onClick={() => setWhat("version")}>
              {item.label}
            </button>
            {shot && shot.versions.length > 1 && (
              <button className={what === "shot" ? "is-on" : ""} onClick={() => setWhat("shot")}>
                Every version
              </button>
            )}
            {list && (
              <button className={what === "list" ? "is-on" : ""} onClick={() => setWhat("list")}>
                {list.name}
              </button>
            )}
          </div>
          <label className="field-label">Title the client sees</label>
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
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
              <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="None" />
            </div>
          </div>
          <label className="check">
            <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} /> Include the team's notes
          </label>
          <label className="check">
            <input type="checkbox" checked={downloads} onChange={(e) => setDownloads(e.target.checked)} /> Let them download the review copy
          </label>
          <p className="muted small">
            Only the review copies are uploaded ({items.length} {items.length === 1 ? "version" : "versions"}{size ? `, ${sizeLabel(size)}` : ""}), sealed so the service can't watch them. Originals stay in your folder.
          </p>
          {storage && (
            <p className="muted small" data-testid="share-storage">
              {size && size > room ? `Your links have ${sizeLabel(Math.max(0, room))} left of ${sizeLabel(storage.cap)}. Take one down to make room for this one.` : `Your links use ${sizeLabel(storage.used)} of ${sizeLabel(storage.cap)}.`}
            </p>
          )}
          {job?.error && <p className="error">{job.error}</p>}
          <div className="dialog-actions">
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn is-primary" data-testid="make-link" disabled={!items.length || (!!size && size > room)} onClick={make}>
              Make link
            </button>
          </div>
        </div>
      )}
      {shares.list.length > 0 && !busy && (
        <div className="share-list">
          <div className="field-label">Links</div>
          {shares.list.map((s) => (
            <div key={s.id} className="share-row">
              <span className="share-title">{s.title}</span>
              <span className="faint">until {new Date(s.expires).toLocaleDateString([], { month: "short", day: "numeric" })}</span>
              <button className="link" onClick={() => void copy(s.url)}>
                Copy
              </button>
              {onLive && (
                <button className="link" title="Lead a live session open to the team and anyone with this link" onClick={() => (onLive(s), close())}>
                  Session
                </button>
              )}
              {shares.owned(s.id) && (
                <button className="link" onClick={() => void shares.remove(s)}>
                  Take down
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
