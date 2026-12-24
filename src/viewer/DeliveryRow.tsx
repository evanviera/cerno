import type { ReactNode } from "react";
import { etaLabel, fileSize } from "../lib/reviewable.js";
import type { Transfer } from "./useTransfer";

interface Props {
  name: string;
  /** Next to the name: how big it is, how many files. */
  detail: string;
  size: number;
  t: Transfer;
  primary: boolean;
  label: string;
  onStart: () => void;
  onPause: () => void;
  /** Said once all of it is saved. */
  saved: string;
  children?: ReactNode;
}

/** A file or folder on the client's page: its name, a button, how far it is. */
export function DeliveryRow({ name, detail, size, t, primary, label, onStart, onPause, saved, children }: Props) {
  const { state, done, waiting, left, error } = t;
  const partly = done > 0 && done < size;
  return (
    <div className="delivery-file" data-testid="delivery-file" data-state={state}>
      <div className="delivery-row">
        <span className="delivery-name" title={name}>
          {name}
        </span>
        <span className="faint">{detail}</span>
        {state === "going" ? (
          <button className="btn" onClick={onPause}>
            Pause
          </button>
        ) : (
          <button className={`btn ${primary && state === "idle" ? "is-primary" : ""}`} data-testid="download" onClick={onStart}>
            {label}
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
          {saved}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {state !== "going" && children}
    </div>
  );
}
