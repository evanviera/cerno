import { useMemo, useState } from "react";
import { ClientReview } from "./ClientReview.js";
import { placeFrom, saveName, savedName, useShareLink, viewerService } from "./useShareLink.js";

// The page a client opens from a link: no app, no account. The key is in the
// link's #fragment, which browsers never send to the server.

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="client-gate">
      <div className="client-card">{children}</div>
    </div>
  );
}

export function ViewerApp() {
  const service = useMemo(viewerService, []);
  const place = useMemo(() => placeFrom(location), []);
  const link = useShareLink(service, place);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const [name, setName] = useState(savedName);
  const [draft, setDraft] = useState(savedName);

  if (!("VideoDecoder" in window)) {
    return (
      <Card>
        <h1>This browser can't play the review</h1>
        <p>Open the link in a current Chrome, Edge, Safari or Firefox.</p>
      </Card>
    );
  }
  if (link.phase === "loading") return <Card>Opening the review…</Card>;
  if (link.phase === "error") {
    return (
      <Card>
        <h1>Can't open this review</h1>
        <p>{link.error}</p>
      </Card>
    );
  }
  if (link.phase === "password") {
    return (
      <Card>
        <h1>This review has a password</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setWrong(null);
            link
              .unlock(password)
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
  if (!name) {
    return (
      <Card>
        <h1>{link.manifest?.title || "Review"}</h1>
        <p>
          {link.manifest?.from} sent you {link.manifest?.items.length === 1 ? "a version" : `${link.manifest?.items.length} versions`} to review. What's your name? It goes on your notes so the team knows who wrote them. The team can also see when the link was opened.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.trim()) return;
            saveName(draft);
            setName(draft.trim());
          }}
        >
          <input autoFocus data-testid="client-name" placeholder="Your name" value={draft} onChange={(e) => setDraft(e.target.value)} />
          <button className="btn is-primary" disabled={!draft.trim()}>
            Start reviewing
          </button>
        </form>
      </Card>
    );
  }
  return <ClientReview link={link} service={service} name={name} linkKey={place!.key} />;
}
