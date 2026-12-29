import { useMemo, useRef, useState } from "react";
import { chipsOf, NO_FILTER, STATUS_NAMES, type Filter, type Order } from "../lib/browse.js";
import { STATUSES } from "../lib/events.js";
import { Cross, Filters } from "./Icons.js";
import { below, Popover, type Point } from "./Popover.js";

// Search, the filter panel, and what's filtered now as chips to take off.
// Above the list on the left, and in "Add files".

interface Props {
  query: string;
  onQuery: (q: string) => void;
  filter: Filter;
  onFilter: (f: Filter) => void;
  /** Left out where the order is the list's own. */
  order?: Order;
  onOrder?: (o: Order) => void;
  group?: boolean;
  onGroup?: (on: boolean) => void;
  autoFocus?: boolean;
}

function Options<T>({ label, options, on, onPick }: { label: string; options: [T, string][]; on: (v: T) => boolean; onPick: (v: T) => void }) {
  return (
    <div className="filter-row" role="group" aria-label={label}>
      <span className="filter-label">{label}</span>
      <span className="filter-options">
        {options.map(([v, text]) => (
          <button key={text} className={`filter-option ${on(v) ? "is-on" : ""}`} aria-pressed={on(v)} onClick={() => onPick(v)}>
            {text}
          </button>
        ))}
      </span>
    </div>
  );
}

export function FilterBar({ query, onQuery, filter, onFilter, order, onOrder, group, onGroup, autoFocus }: Props) {
  const [at, setAt] = useState<Point | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const chips = useMemo(() => chipsOf(filter), [filter]);
  // Picking what's on already takes it off.
  const set = <K extends "copy" | "notes" | "type" | "days">(k: K) => ({
    on: (v: Filter[K]) => filter[k] === v,
    onPick: (v: Filter[K]) => onFilter({ ...filter, [k]: filter[k] === v ? null : v })
  });
  return (
    <div className="side-search">
      <div className="search-row">
        <input
          type="search"
          placeholder="Search files and notes"
          aria-label="Search names, folders and notes"
          data-testid="search"
          autoFocus={autoFocus}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              e.stopPropagation();
              onQuery("");
            } else if (e.key !== "Escape") e.stopPropagation();
          }}
        />
        <button
          ref={button}
          className={`icon-btn ${chips.length || at ? "is-on" : ""}`}
          title={onOrder ? "Filter and sort" : "Filter"}
          aria-label={onOrder ? "Filter and sort" : "Filter"}
          aria-expanded={!!at}
          data-testid="filter"
          data-popover
          onClick={() => setAt(at ? null : below(button.current!))}
        >
          <Filters />
        </button>
      </div>
      {chips.length > 0 && (
        <div className="filter-chips" data-testid="filter-chips">
          {chips.map((c) => (
            <button key={c.key} className="filter-chip" title="Take this filter off" onClick={() => onFilter(c.without)}>
              {c.label} <Cross />
            </button>
          ))}
          {chips.length > 1 && (
            <button className="link" onClick={() => onFilter(NO_FILTER)}>
              Clear
            </button>
          )}
        </div>
      )}
      {at && (
        <Popover at={at} label="Filter" className="filter-panel" testId="filter-panel" onClose={() => setAt(null)}>
          <Options
            label="Status"
            options={(["none", ...STATUSES] as const).map((s) => [s, STATUS_NAMES[s]])}
            on={(s) => filter.status.includes(s)}
            onPick={(s) => onFilter({ ...filter, status: filter.status.includes(s) ? filter.status.filter((x) => x !== s) : [...filter.status, s] })}
          />
          <Options label="Ready" options={[["ready", "Ready to watch"], ["waiting", "Not prepared"]]} {...set("copy")} />
          <Options label="Notes" options={[["open", "Open notes"], ["new", "New to me"]]} {...set("notes")} />
          <Options label="Type" options={[["movie", "Movies"], ["still", "Stills"]]} {...set("type")} />
          <Options label="Changed" options={[[1, "Today"], [7, "Last 7 days"], [30, "Last 30 days"]]} {...set("days")} />
          {onOrder && (
            <>
              <div className="menu-sep" />
              <Options label="Sort by" options={[["folder", "Folder"], ["recent", "Newest"], ["name", "Name"]]} on={(v) => order === v} onPick={(v) => onOrder(v as Order)} />
            </>
          )}
          {onGroup && <Options label="Versions" options={[[true, "In one row"], [false, "Each on its own"]]} on={(v) => group === v} onPick={(v) => onGroup(v)} />}
        </Popover>
      )}
    </div>
  );
}
