import { useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { insertMention, matchNames, mentionQuery, splitMentions, type Teammate } from "../lib/mentions.js";
import { Avatar } from "./Avatar.js";

// Typing "@" in a note or reply lists the team; ↑↓ to move, Enter or Tab to
// pick, Esc to close. Names show highlighted in notes, yours a little more.

type Field = HTMLTextAreaElement | HTMLInputElement;

export function useMentionPicker(team: Teammate[], value: string, setValue: (v: string) => void, field: RefObject<Field | null>) {
  const [caret, setCaret] = useState<number | null>(null);
  const [pick, setPick] = useState({ query: "", i: 0 });
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const q = caret !== null && team.length ? mentionQuery(value, caret) : null;
  const matches =
    q && q.start !== closedAt
      ? matchNames(
          team.map((t) => t.name),
          q.query
        )
      : [];
  const open = matches.length > 0;
  const at = open && pick.query === q?.query ? Math.min(pick.i, matches.length - 1) : 0;

  const choose = (name: string) => {
    if (!q || caret === null) return;
    const r = insertMention(value, q.start, caret, name);
    setValue(r.text);
    setCaret(r.caret);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(r.caret, r.caret);
    });
  };

  return {
    open,
    /** Call first in the field's onKeyDown; true means the picker used the key. */
    onKeyDown(e: KeyboardEvent<Field>): boolean {
      if (!open || !q) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const d = e.key === "ArrowDown" ? 1 : -1;
        setPick({ query: q.query, i: (at + d + matches.length) % matches.length });
      } else if (e.key === "Enter" || e.key === "Tab") choose(matches[at]);
      else if (e.key === "Escape") setClosedAt(q.start);
      else return false;
      e.preventDefault();
      e.stopPropagation();
      return true;
    },
    /** For the field's onSelect: where the caret is. */
    track(e: SyntheticEvent<Field>) {
      setCaret(e.currentTarget.selectionStart);
      if (closedAt !== null && !value.slice(closedAt).startsWith("@")) setClosedAt(null);
    },
    list: open ? (
      <ul className="mention-list" data-testid="mention-list" role="listbox">
        {matches.map((n, i) => (
          <li
            key={n}
            role="option"
            aria-selected={i === at}
            className={i === at ? "is-on" : ""}
            onMouseDown={(e) => {
              e.preventDefault();
              choose(n);
            }}
          >
            <Avatar name={n} id={team.find((t) => t.name === n)?.device ?? n} small />
            {n}
          </li>
        ))}
      </ul>
    ) : null
  };
}

/** Note text with "@Name" picked out. */
export function MentionText({ text, team, myName }: { text: string; team: Teammate[]; myName: string }) {
  const all = team.map((t) => t.name);
  if (myName) all.push(myName);
  const pieces = splitMentions(text, all);
  if (pieces.length === 1 && !pieces[0].mention) return <>{text}</>;
  return (
    <>
      {pieces.map((p, i) =>
        p.mention ? (
          <span key={i} className={`mention ${p.mention === myName ? "is-me" : ""}`} data-testid="mention">
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        )
      )}
    </>
  );
}
