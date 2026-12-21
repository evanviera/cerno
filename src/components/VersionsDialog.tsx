import { useMemo, useState } from "react";
import type { MediaItem, Shot } from "../types";
import type { EventBody } from "../lib/events";
import type { Maybe } from "../lib/versions";
import { alike, automatic, combine, separate, setNumber } from "../lib/corrections.js";
import { parseNumber } from "../lib/versions.js";
import { Dialog } from "./Dialog.js";

// Correct what counts as a version: renumber or take out a file, or combine
// this shot with another one. Shared with the team through the folder's notes;
// the files keep their names and places.

interface Props {
  shot: Shot;
  shots: Shot[];
  maybe: Maybe[];
  poster: (item: MediaItem) => string | null;
  onFix: (events: EventBody[], done: string) => void;
  onClose: () => void;
}

const SHOWN = 6;

function length(seconds: number | undefined): string {
  if (!seconds) return "";
  const s = Math.max(1, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
}

function Row({ item, alone, img, onFix, onSeparate }: { item: MediaItem; alone: boolean; img: string | null; onFix: Props["onFix"]; onSeparate: () => void }) {
  const [text, setText] = useState(item.number ?? "");
  const bad = text.trim() !== "" && !parseNumber(text).length;
  const save = () => {
    if (bad) return setText(item.number ?? "");
    const next = parseNumber(text).join(".");
    if (next !== (item.number ?? "")) onFix(setNumber(item, next), next ? `Now v${next}` : "Back to the file's own number");
  };
  const folder = item.paths[0].split("/").slice(0, -1).join("/");
  const facts = [
    folder || "Top of the folder",
    length(item.seconds),
    item.copies?.length ? `${item.copies.length} more ${item.copies.length === 1 ? "copy" : "copies"}` : "",
    item.fixedBy ? `Put here by ${item.fixedBy}` : ""
  ].filter(Boolean);
  return (
    <div className="fix-row" data-testid="version-row">
      <label className={`fix-number ${bad ? "is-bad" : ""}`} title={item.id ? "Version number" : "This file is online only, so its number can't be changed yet"}>
        v
        <input
          value={text}
          placeholder="–"
          disabled={!item.id}
          aria-label={`Version number of ${item.name}`}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => (e.stopPropagation(), e.key === "Enter" && e.currentTarget.blur())}
        />
      </label>
      <span className="shot-thumb">{img ? <img src={img} alt="" draggable={false} /> : <span className="shot-thumb-empty" />}</span>
      <span className="fix-text">
        <span className="fix-name" title={item.name}>
          {item.name}
        </span>
        <span className="fix-facts" title={item.copies?.length ? `Also at:\n${item.copies.join("\n")}` : undefined}>
          {facts.join(" · ")}
        </span>
      </span>
      {!alone && (
        <button className="btn" disabled={!item.id} data-testid="separate" title="Not a version of this shot: list it on its own" onClick={onSeparate}>
          Separate
        </button>
      )}
    </div>
  );
}

export function VersionsDialog({ shot, shots, maybe, poster, onFix, onClose }: Props) {
  const [query, setQuery] = useState("");
  const near = useMemo(() => alike(shot, shots), [shot, shots]);
  const asked = new Set(maybe.flatMap((m) => (m.a === shot.key ? [m.b] : m.b === shot.key ? [m.a] : [])));
  const q = query.trim().toLowerCase();
  const likely = near.filter((x) => x.score > 0 || asked.has(x.shot.key)).sort((x, y) => Number(asked.has(y.shot.key)) - Number(asked.has(x.shot.key)));
  const found = (q ? near.filter(({ shot: s }) => `${s.name} ${s.dir} ${s.versions.map((v) => v.name).join(" ")}`.toLowerCase().includes(q)) : likely).slice(0, SHOWN).map((x) => x.shot);
  return (
    <Dialog title={`Versions of ${shot.name}`} onClose={onClose} wide testId="versions-dialog">
      <p className="muted">Everyone on this folder sees what you change here, and later versions follow. The files keep their names and places.</p>
      <div className="fix-rows">
        {shot.versions.map((v) => (
          <Row
            key={`${v.id || v.paths[0]}:${v.number ?? ""}`}
            item={v}
            alone={shot.versions.length < 2}
            img={poster(v)}
            onFix={onFix}
            onSeparate={() => onFix(separate(shot, v), `${v.label} is on its own now`)}
          />
        ))}
      </div>
      <div className="fix-head">Combine with another shot</div>
      <input
        className="field"
        placeholder="Find a shot"
        value={query}
        data-testid="combine-search"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
      />
      <div className="fix-found">
        {found.map((s) => (
          <button
            key={s.key}
            className="fix-other"
            data-testid="combine-with"
            data-shot={s.name}
            title={`${s.dir}\n${s.versions.map((v) => v.name).join("\n")}`}
            onClick={() => (onFix(combine(shot, s), "Combined"), setQuery(""))}
          >
            <span className="fix-name">{s.name}</span>
            <span className="fix-facts">
              {asked.has(s.key) ? "Looks like the same shot · " : ""}
              {s.versions
                .map((v) => v.label)
                .slice(-4)
                .join(", ")}
            </span>
          </button>
        ))}
        {!found.length && q && <div className="fix-facts">Nothing matches.</div>}
      </div>
      <div className="dialog-actions">
        {shot.fixed && (
          <button
            className="btn"
            data-testid="automatic"
            title="Undo every change made to this shot by hand: numbers, combined and separated files"
            onClick={() => onFix(automatic(shot), "Back to automatic")}
          >
            Back to automatic
          </button>
        )}
        <button className="btn is-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
