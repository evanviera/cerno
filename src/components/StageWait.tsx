import type { MediaItem, ProxyProgress, QueuedJob } from "../types";
import type { Project } from "./useProject";
import { etaLabel } from "../lib/reviewable.js";
import { PrepBar } from "./ShotListParts.js";

// The stage while an item has no review copy yet: how far along it is, how
// long it has left, where it is in line, or what's needed from the person.

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

interface Props {
  item: MediaItem;
  project: Project;
  progress: ProxyProgress | undefined;
}

export function StageWait({ item, project, progress }: Props) {
  const queue: QueuedJob[] = project.queue.filter((j) => j.kind !== "scrub");
  const at = queue.findIndex((j) => j.id === item.id);
  const busy = Object.values(project.progress).some((p) => p.state === "making" && p.id !== item.id);
  let body: React.ReactNode;
  if (item.kind === "sequence" && !progress && at < 0) {
    body = (
      <>
        <p>
          <b>{item.name}</b> is an image sequence of {item.paths.length} frames. What frame rate should it play at?
        </p>
        <div className="row">
          {([[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1]] as [number, number][]).map((f) => (
            <button key={f.join("/")} className="btn" onClick={() => void project.makeSequence(item.id, f)}>
              {f[1] === 1 ? f[0] : (f[0] / f[1]).toFixed(3)}
            </button>
          ))}
        </div>
      </>
    );
  } else if (progress?.state === "making") {
    const pct = progress.pct ?? 0;
    body = (
      <>
        <div className="wait-title">Preparing a review copy</div>
        <div className="wait-name">{item.name}</div>
        <PrepBar pct={pct} />
        <div className="wait-sub">
          <span>{Math.round(pct * 100)}%</span>
          <span>{etaLabel(progress.eta) || "Working out the time left…"}</span>
        </div>
        {queue.length > 0 && (
          <p className="faint">
            {queue.length} more {queue.length === 1 ? "file waits" : "files wait"} after this one.
          </p>
        )}
      </>
    );
  } else if (progress?.state === "failed") {
    body = (
      <>
        <p>Couldn't prepare this file. {progress.error}</p>
        <div className="row">
          <button className="btn" onClick={() => void project.retry(item)}>
            Try again
          </button>
        </div>
      </>
    );
  } else if (item.paths[0] in project.downloads) {
    const pct = project.downloads[item.paths[0]] ?? 0;
    body = (
      <>
        <div className="wait-title">Downloading from the cloud</div>
        <div className="wait-name">{item.name}</div>
        <PrepBar pct={pct} />
        <div className="wait-sub">
          <span>{Math.round(pct * 100)}%</span>
        </div>
      </>
    );
  } else if (!item.local) {
    body = (
      <>
        <p>This file is online only on this computer, and nobody has prepared it yet. Its review copy appears here once someone who has the file opens this folder, or you can download it and prepare it here.</p>
        <div className="row">
          <button className="btn is-primary" data-testid="download" onClick={() => void project.download(item)}>
            Download and prepare ({sizeLabel(item.size)})
          </button>
        </div>
      </>
    );
  } else if (progress?.state === "claimed") {
    body = <p>Being prepared on {progress.by ?? "another computer"}…</p>;
  } else if (at >= 0) {
    const ahead = at + (busy ? 1 : 0);
    body = (
      <>
        <div className="wait-title">{at === 0 ? "Up next" : "In line to prepare"}</div>
        <div className="wait-name">{item.name}</div>
        <PrepBar pct={0} />
        <div className="wait-sub">
          <span>{at > 0 ? `${ahead} ${ahead === 1 ? "file" : "files"} ahead of it` : busy ? "Starts as soon as the one being prepared now is done." : "Starts in a moment."}</span>
        </div>
        {at > 0 && (
          <div className="row">
            <button className="btn is-primary" data-testid="prepare-next" onClick={() => project.prioritize(item.id)}>
              Prepare this next
            </button>
          </div>
        )}
      </>
    );
  } else {
    body = <p>Waiting for the review copy…</p>;
  }
  return (
    <div className="stage-empty" data-testid="stage-wait">
      <div className="wait-card">{body}</div>
    </div>
  );
}
