import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import type { MediaMeta } from "../types";
import type { Note } from "../lib/state";
import { timecodeAt } from "../lib/timecode.js";
import { Avatar } from "./Avatar.js";

export interface NotesPanelHandle {
  focus(): void;
}

interface Props {
  notes: Note[];
  /** Notes from earlier versions, shown faded so you can check each was dealt with. */
  earlier: { label: string; notes: Note[] }[];
  meta: MediaMeta | null;
  frame: number;
  loop: { in: number; out: number } | null;
  me: string;
  pendingStrokes: number;
  activeId: string | null;
  canWrite: boolean;
  onSelect: (n: Note) => void;
  onAdd: (text: string, range: boolean) => void;
  onReply: (n: Note, text: string) => void;
  /** Leave out to hide Resolve (client links). */
  onResolve?: (n: Note, resolved: boolean) => void;
  onEdit: (n: Note, text: string) => void;
  onDelete: (n: Note) => void;
  onClearStrokes: () => void;
  extra?: (n: Note) => React.ReactNode;
}

function when(at: number) {
  const d = new Date(at);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function NoteItem({ n, meta, me, active, faded, onSelect, onReply, onResolve, onEdit, onDelete, extra }: { n: Note; meta: MediaMeta | null; me: string; active: boolean; faded?: boolean } & Pick<Props, "onSelect" | "onReply" | "onResolve" | "onEdit" | "onDelete" | "extra">) {
  const [reply, setReply] = useState("");
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const frameLabel = n.frameEnd !== undefined ? `${n.frame + 1}–${n.frameEnd + 1}` : `${n.frame + 1}`;
  return (
    <li className={`note ${active ? "is-active" : ""} ${n.resolved ? "is-resolved" : ""} ${faded ? "is-faded" : ""}`} data-testid="note" data-note={n.id}>
      <button className="note-head" onClick={() => onSelect(n)}>
        <Avatar name={n.name} id={n.by} small />
        <span className="note-who">{n.name}</span>
        {n.client && <span className="chip">Client</span>}
        <span className="note-frame" title={meta ? timecodeAt(n.frame, meta.fps, meta.timecode) : undefined}>
          {frameLabel}
        </span>
        {n.drawing.length > 0 && <span className="note-drawn" title="Has a drawing" />}
        <span className="note-when">{when(n.at)}</span>
      </button>
      {editing !== null ? (
        <textarea
          className="note-edit"
          autoFocus
          value={editing}
          onChange={(e) => setEditing(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (editing.trim()) onEdit(n, editing.trim());
              setEditing(null);
            }
            if (e.key === "Escape") setEditing(null);
          }}
        />
      ) : (
        n.text && (
          <p className="note-text" onClick={() => onSelect(n)}>
            {n.text}
            {n.edited && <span className="note-edited"> (edited)</span>}
          </p>
        )
      )}
      {n.replies.length > 0 && (
        <ul className="replies">
          {n.replies.map((r) => (
            <li key={r.id}>
              <span className="note-who">{r.name}</span> {r.text}
            </li>
          ))}
        </ul>
      )}
      {!faded && (
        <div className="note-actions">
          <button className="link" onClick={() => setReplying((v) => !v)}>
            Reply
          </button>
          {onResolve && (
            <button className="link" data-testid="resolve" onClick={() => onResolve(n, !n.resolved)}>
              {n.resolved ? "Reopen" : "Resolve"}
            </button>
          )}
          {n.by === me && (
            <>
              <button className="link" onClick={() => setEditing(n.text)}>
                Edit
              </button>
              <button className="link" onClick={() => onDelete(n)}>
                Delete
              </button>
            </>
          )}
          {extra?.(n)}
          {n.resolved && <span className="note-resolved">Resolved by {n.resolved.name}</span>}
        </div>
      )}
      {replying && (
        <input
          className="reply-input"
          autoFocus
          placeholder="Reply"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && reply.trim()) {
              onReply(n, reply.trim());
              setReply("");
              setReplying(false);
            }
            if (e.key === "Escape") setReplying(false);
          }}
        />
      )}
    </li>
  );
}

export const NotesPanel = forwardRef<NotesPanelHandle, Props>(function NotesPanel(props, ref) {
  const { notes, earlier, meta, frame, loop, me, pendingStrokes, activeId, canWrite, onAdd, onClearStrokes } = props;
  const handlers = { onSelect: props.onSelect, onReply: props.onReply, onResolve: props.onResolve, onEdit: props.onEdit, onDelete: props.onDelete, extra: props.extra };
  const [text, setText] = useState("");
  const [range, setRange] = useState(false);
  const [show, setShow] = useState<"open" | "all">("all");
  const input = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }));
  const visible = show === "open" ? notes.filter((n) => !n.resolved) : notes;
  const open = notes.filter((n) => !n.resolved).length;

  const save = () => {
    if (!text.trim() && pendingStrokes === 0) return;
    onAdd(text.trim(), range && !!loop);
    setText("");
    setRange(false);
  };

  return (
    <aside className="notes-panel" data-testid="notes-panel">
      <header className="panel-head">
        <span className="panel-title">Notes</span>
        <span className="panel-meta">{open} open</span>
        <div className="seg">
          <button className={show === "all" ? "is-on" : ""} onClick={() => setShow("all")}>
            All
          </button>
          <button className={show === "open" ? "is-on" : ""} onClick={() => setShow("open")}>
            Open
          </button>
        </div>
      </header>
      <ul className="notes-list">
        {visible.length === 0 && <li className="empty">{notes.length ? "Everything here is resolved." : "No notes yet. Press N to write one on this frame, or D to draw."}</li>}
        {visible.map((n) => (
          <NoteItem key={n.id} n={n} meta={meta} me={me} active={n.id === activeId} {...handlers} />
        ))}
        {earlier.map((g) =>
          g.notes.length ? (
            <li key={g.label} className="earlier">
              <div className="earlier-head">From {g.label}</div>
              <ul>
                {g.notes.map((n) => (
                  <NoteItem key={n.id} n={n} meta={meta} me={me} active={false} faded {...handlers} />
                ))}
              </ul>
            </li>
          ) : null
        )}
      </ul>
      {canWrite && (
        <div className="composer">
          <div className="composer-meta">
            <span>
              Frame <b>{frame + 1}</b>
              {meta && <span className="tc-sep"> {timecodeAt(frame, meta.fps, meta.timecode)}</span>}
            </span>
            {loop && (
              <label className="check">
                <input type="checkbox" checked={range} onChange={(e) => setRange(e.target.checked)} /> Frames {loop.in + 1}–{loop.out + 1}
              </label>
            )}
          </div>
          {pendingStrokes > 0 && (
            <div className="composer-strokes">
              Drawing with {pendingStrokes} {pendingStrokes === 1 ? "stroke" : "strokes"}
              <button className="link" onClick={onClearStrokes}>
                Clear
              </button>
            </div>
          )}
          <textarea
            ref={input}
            data-testid="note-input"
            placeholder="Write a note on this frame"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                save();
              }
              if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
            }}
          />
          <div className="composer-row">
            <span className="hint">Enter to save</span>
            <button className="btn is-primary" data-testid="save-note" disabled={!text.trim() && pendingStrokes === 0} onClick={save}>
              Save note
            </button>
          </div>
        </div>
      )}
    </aside>
  );
});
