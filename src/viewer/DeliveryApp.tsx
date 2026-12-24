import { useEffect, useMemo, useRef, useState } from "react";
import type { ShareInfoPublic } from "../lib/share";
import { shareInfo } from "../lib/share.js";
import { plainUrl, readDelivery, type DeliveryManifest } from "../lib/delivery.js";
import { fileSize } from "../lib/reviewable.js";
import { placeFrom, viewerService } from "./useShareLink.js";
import { DeliveryFile } from "./DeliveryFile.js";
import { DeliveryFolder } from "./DeliveryFolder.js";
import { remember, tidy } from "./kept.js";

// The page a client opens to download files (/d/<id>#<key>): no app, no
// account, nothing to review. Like a review link, the key is in the #fragment.

type Open = { info: ShareInfoPublic; manifest: DeliveryManifest; key: Uint8Array };

export function DeliveryApp() {
  const service = useMemo(viewerService, []);
  const place = useMemo(() => placeFrom(location), []);
  const [open, setOpen] = useState<Open | null>(null);
  const [info, setInfo] = useState<ShareInfoPublic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(new Set<number>());

  const unlock = async (i: ShareInfoPublic, pw: string) => {
    const { manifest, key } = await readDelivery(service, place!.id, place!.key, pw);
    document.title = manifest.title;
    if (!manifest.plain) remember(place!.id, i.expires, manifest.files.length);
    setOpen({ info: i, manifest, key });
  };

  useEffect(() => {
    if (!place) {
      setError("This link is missing its key. Ask for the link again, and copy all of it.");
      return;
    }
    document.title = "Download";
    void (async () => {
      await tidy().catch(() => {});
      const i = await shareInfo(service, place.id);
      setInfo(i);
      if (!i.password) await unlock(i, "");
    })().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, place]);

  if (error) {
    return (
      <Card>
        <h1>Can't open this link</h1>
        <p>{error}</p>
      </Card>
    );
  }
  if (!open && info?.password) {
    return (
      <Card>
        <h1>These files have a password</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setWrong(null);
            unlock(info, password)
              .catch((err: unknown) => setWrong(err instanceof Error ? err.message : String(err)))
              .finally(() => setBusy(false));
          }}
        >
          <input type="password" autoFocus data-testid="link-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {wrong && <p className="error">{wrong}</p>}
          <button className="btn is-primary" disabled={!password || busy}>
            Open
          </button>
        </form>
      </Card>
    );
  }
  if (!open) return <Card>Opening the link…</Card>;

  const { manifest: m, key } = open;
  const until = new Date(open.info.expires).toLocaleDateString([], { month: "long", day: "numeric" });
  const total = m.files.reduce((t, f) => t + f.size, 0);
  const count = m.files.reduce((t, f) => t + (f.folder ?? 1), 0);
  const some = (n: number) => (n === 1 ? "1 file" : `${n.toLocaleString()} files`);
  const what = m.files.length > 1 ? `${some(count)}, ${fileSize(total)}` : m.files[0]?.folder !== undefined ? `a folder of ${some(count)}` : "a file";
  const detail = (f: { size: number; folder?: number }) => (f.folder === undefined ? fileSize(f.size) : `${some(f.folder)}, ${fileSize(f.size)}`);
  return (
    <Card>
      <h1>{m.title}</h1>
      <p className="muted">
        {m.from ? `${m.from} sent you ` : "You were sent "}
        {what}. The link works until {until}.
      </p>
      {m.note && <p className="delivery-note">{m.note}</p>}
      <div className="delivery-files">
        {m.files.map((f, n) =>
          m.plain ? (
            <div key={n} className="delivery-file" data-testid="delivery-file">
              <div className="delivery-row">
                <span className="delivery-name" title={f.name}>
                  {f.name}
                </span>
                <span className="faint">{detail(f)}</span>
                <a className={`btn ${n === 0 ? "is-primary" : ""}`} data-testid="download" href={plainUrl(service, place!.id, n, f.name)} download={f.name}>
                  Download
                </a>
              </div>
            </div>
          ) : f.folder !== undefined ? (
            <DeliveryFolder key={n} service={service} id={place!.id} sealKey={key} n={n} name={f.name} size={f.size} detail={detail(f)} active={active.current} primary={n === 0} files={f.folder} expires={open.info.expires} />
          ) : (
            <DeliveryFile key={n} service={service} id={place!.id} sealKey={key} n={n} name={f.name} size={f.size} detail={detail(f)} active={active.current} primary={n === 0} />
          )
        )}
      </div>
      <p className="muted small">
        {m.plain
          ? "If a download stops, choose Resume in your browser's downloads. Download tools can use these links too."
          : "Keep this page open while it downloads. If the connection drops it carries on by itself, and if the page closes, open the link again in this browser to carry on from there."}
      </p>
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="client-gate">
      <div className="client-card is-delivery">{children}</div>
    </div>
  );
}
