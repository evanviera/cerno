import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MediaItem, Shot } from "../types";
import type { ReviewList } from "../lib/state";
import type { Project } from "./useProject";
import { changeList, entriesOf, finder, moveTo, refOf, refsOf, sendOrder, type Hit, type ListEntry } from "../lib/lists.js";
import { newCopies } from "../lib/reviewable.js";
import { AddFiles } from "./AddFiles.js";
import { ItemMenu } from "./ItemMenu.js";
import type { Point } from "./Popover";

// Review lists on screen: which one is open, and everything people do to them.
// Each change is one event in the team's folder. The changes that take
// something away can be undone.

export interface OpenList {
  list: ReviewList;
  entries: ListEntry[];
  /** Its versions as they'd be sent to a client. */
  items: MediaItem[];
}

/** A name being typed: for a new list (with these in it), or for one there is. */
export type Naming = { id: null; items: MediaItem[]; open: boolean } | { id: string };

/** Right-clicked files: one or several, or a row of the open list. */
export interface MenuFor {
  at: Point;
  title: string;
  items: MediaItem[];
  shot?: Shot;
  /** Its place in the open list, and how it's called there. */
  entry?: { ref: string; at: number; of: number };
}

export interface ListActions {
  /** Go into a list, onto its first version; null: every file. */
  open(id: string | null): void;
  startNew(items?: MediaItem[]): void;
  startRename(id: string): void;
  /** The name typed; empty changes nothing. */
  nameIt(name: string): void;
  duplicate(list: ReviewList): void;
  remove(list: ReviewList): void;
  /** Put these in, or take them out if they're all in it already. */
  toggle(list: ReviewList, items: MediaItem[]): void;
  add(list: ReviewList, items: MediaItem[]): void;
  has(list: ReviewList, items: MediaItem[]): boolean;
  takeOut(ref: string): void;
  move(from: number, to: number): void;
  /** Use the latest version in place of this one. */
  useNewer(ref: string, newer: MediaItem): void;
  pickFiles(): void;
  menu(m: MenuFor | null): void;
  /** Bring what's in the open list here and make its review copies, before other files. */
  prepare(): void;
  stopPreparing(): void;
}

export interface Lists {
  all: ReviewList[];
  open: OpenList | null;
  naming: Naming | null;
  /** Downloading the open list's files, one after another. */
  fetching: { done: number; of: number } | null;
  act: ListActions;
}

interface Options {
  project: Project;
  ready: (id: string) => boolean;
  poster: (item: MediaItem) => string | null;
  item: MediaItem | null;
  onPick: (hit: Hit) => void;
  onEditVersions: (shot: Shot) => void;
  /** Names are typed in the list on the left, so it has to be there. */
  onShow: () => void;
  flash: (t: string) => void;
}

const count = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
const nameOf = (items: MediaItem[]) => (items.length === 1 ? items[0].name : count(items.length));

export function useLists(o: Options): { lists: Lists; ui: ReactNode } {
  const { project, ready } = o;
  const all = project.state.lists;
  const [openId, setOpenId] = useState<string | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState<MenuFor | null>(null);
  const [done, setDone] = useState<{ text: string; undo: () => void } | null>(null);
  const [fetching, setFetching] = useState<Lists["fetching"]>(null);
  const stop = useRef(false);

  const find = useMemo(() => finder(project.shots, project.metas), [project.shots, project.metas]);
  const open = useMemo((): OpenList | null => {
    const list = all.find((l) => l.id === openId);
    if (!list) return null;
    const entries = entriesOf(list.items, find, project.leftOut);
    return { list, entries, items: sendOrder(entries) };
  }, [all, openId, find, project.leftOut]);

  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(null), 8000);
    return () => window.clearTimeout(t);
  }, [done]);

  const now = useRef({ ...o, all, open, find, naming });
  now.current = { ...o, all, open, find, naming };

  // Stable, so the list on the left doesn't re-render with every frame.
  const act = useMemo((): ListActions => {
    const entries = (list: ReviewList) => entriesOf(list.items, now.current.find, now.current.project.leftOut);
    /** The list as it is now, not as it was when a menu opened. */
    const fresh = (list: ReviewList) => now.current.all.find((l) => l.id === list.id) ?? list;
    const save = (list: ReviewList, items: string[]) => void now.current.project.add(changeList(list, { items }));
    const has = (list: ReviewList, items: MediaItem[]) => {
      const inIt = new Set(list.items.map((ref) => now.current.find(ref)?.item));
      return items.length > 0 && items.every((v) => inIt.has(v));
    };
    const create = (name: string, items: string[]) => {
      const id = `list_${Math.random().toString(36).slice(2, 10)}`;
      void now.current.project.add({ kind: "list", list: { id, name, items } });
      return id;
    };
    const without = (list: ReviewList, items: string[], text: string) => {
      const before = list.items;
      save(list, items);
      setDone({ text, undo: () => save(fresh(list), before) });
    };
    const add = (from: ReviewList, items: MediaItem[]) => {
      const list = fresh(from);
      const more = items.filter((v) => !has(list, [v]));
      if (more.length) save(list, [...refsOf(entries(list)), ...more.map(refOf)]);
      // Something from the open list on screen, not what was there before.
      const { open, item, find, onPick } = now.current;
      if (open?.list.id === list.id && !open.entries.some((e) => e.hit?.item === item) && more.length && !(item && more.includes(item))) {
        const first = find(refOf(more[0]));
        if (first) onPick(first);
      }
      now.current.flash(more.length ? `Added ${nameOf(more)} to ${list.name}` : `Already in ${list.name}`);
    };
    return {
      open(id) {
        setOpenId(id);
        const { all, find, item, onPick } = now.current;
        const list = all.find((l) => l.id === id);
        if (!list || (item && has(list, [item]))) return;
        const first = list.items.map(find).find((h) => h);
        if (first) onPick(first);
      },
      startNew(items = []) {
        now.current.onShow();
        setNaming({ id: null, items, open: !items.length });
      },
      startRename(id) {
        now.current.onShow();
        setNaming({ id });
      },
      nameIt(typed) {
        const { naming, all, flash } = now.current;
        const name = typed.trim();
        setNaming(null);
        if (!naming || !name) return;
        if (naming.id !== null) {
          const list = all.find((l) => l.id === naming.id);
          if (list && list.name !== name) void now.current.project.add(changeList(list, { name }));
          return;
        }
        const id = create(name, naming.items.map(refOf));
        if (naming.open) setOpenId(id);
        else flash(`Added ${nameOf(naming.items)} to ${name}`);
      },
      duplicate(from) {
        const list = fresh(from);
        const id = create(`${list.name} copy`, refsOf(entries(list)));
        setOpenId(id);
        setNaming({ id });
      },
      remove(from) {
        const list = fresh(from);
        void now.current.project.add({ kind: "unlist", target: list.id });
        setDone({ text: `Deleted ${list.name}`, undo: () => void now.current.project.add({ kind: "list", list: { id: list.id, name: list.name, items: list.items } }) });
      },
      has,
      add,
      toggle(from, items) {
        const list = fresh(from);
        if (!has(list, items)) return add(list, items);
        const out = new Set(items);
        without(list, refsOf(entries(list).filter((e) => !e.hit || !out.has(e.hit.item))), `Removed ${nameOf(items)} from ${list.name}`);
      },
      takeOut(ref) {
        const { open } = now.current;
        if (!open) return;
        const gone = open.entries.find((e) => e.ref === ref);
        without(open.list, refsOf(open.entries.filter((e) => e.ref !== ref)), `Removed ${gone?.hit?.item.name ?? "it"} from ${open.list.name}`);
      },
      move(from, to) {
        const { open } = now.current;
        if (open && to !== from && to !== from + 1) save(open.list, moveTo(refsOf(open.entries), from, to));
      },
      useNewer(ref, newer) {
        const { open, find, onPick } = now.current;
        if (!open) return;
        save(open.list, refsOf(open.entries).map((r, i) => (open.entries[i].ref === ref ? refOf(newer) : r)));
        const hit = find(refOf(newer));
        if (hit) onPick(hit);
      },
      pickFiles: () => setPicking(true),
      menu: setMenu,
      prepare() {
        const { open, project, ready } = now.current;
        if (!open) return;
        const items = open.entries.flatMap(({ hit }) => (hit && !ready(hit.item.id) ? [hit.item] : []));
        const line = newCopies(project.queue);
        for (const v of [...items].reverse()) if (line.some((j) => j.id === v.id)) project.prioritize(v.id);
        const online = items.filter((v) => !v.local);
        if (!online.length) return;
        stop.current = false;
        void (async () => {
          for (const [i, v] of online.entries()) {
            if (stop.current) break;
            setFetching({ done: i, of: online.length });
            await now.current.project.download(v);
          }
          setFetching(null);
        })();
      },
      stopPreparing: () => void (stop.current = true)
    };
  }, []);

  // Leaving the project stops the downloads still to come.
  useEffect(() => () => void (stop.current = true), []);

  const lists = useMemo((): Lists => ({ all, open, naming, fetching, act }), [all, open, naming, fetching, act]);
  const closeMenu = useCallback(() => setMenu(null), []);
  const ui = (
    <>
      {menu && <ItemMenu menu={menu} lists={lists} onEditVersions={o.onEditVersions} onClose={closeMenu} />}
      {picking && open && (
        <AddFiles
          list={open.list}
          shots={project.shots}
          state={project.state}
          ready={ready}
          poster={o.poster}
          has={(v) => act.has(open.list, [v])}
          onAdd={(items) => (setPicking(false), act.add(open.list, items))}
          onClose={() => setPicking(false)}
        />
      )}
      {done && (
        <div className="toast has-action" data-testid="list-undo">
          {done.text}{" "}
          <button className="link" onClick={() => (done.undo(), setDone(null))}>
            Undo
          </button>
        </div>
      )}
    </>
  );
  return { lists, ui };
}
