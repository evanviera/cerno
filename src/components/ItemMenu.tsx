import type { Shot } from "../types";
import { Popover } from "./Popover.js";
import type { Lists, MenuFor } from "./useLists";

/** Right-click on a file (or A on the one that's open): the lists it's in, and what else can be done with it. */
export function ItemMenu({ menu, lists, onEditVersions, onClose }: { menu: MenuFor; lists: Lists; onEditVersions: (shot: Shot) => void; onClose: () => void }) {
  const { act, all, open } = lists;
  const { items, entry, shot } = menu;
  const others = entry ? all.filter((l) => l.id !== open?.list.id) : all;
  const go = (f: () => void) => () => (onClose(), f());
  return (
    <Popover at={menu.at} label={menu.title} testId="item-menu" onClose={onClose}>
      {entry && open && (
        <>
          <button className="menu-item" onClick={go(() => act.takeOut(entry.ref))}>
            Remove from {open.list.name}
          </button>
          <button className="menu-item" disabled={entry.at === 0} onClick={go(() => act.move(entry.at, entry.at - 1))}>
            Move up
          </button>
          <button className="menu-item" disabled={entry.at === entry.of - 1} onClick={go(() => act.move(entry.at, entry.at + 2))}>
            Move down
          </button>
          <div className="menu-sep" />
        </>
      )}
      {items.length > 0 && (
        <>
          <div className="menu-note">{entry ? "Also add to" : `Add ${menu.title} to a list`}</div>
          <div className="menu-scroll">
            {others.map((l) => {
              const on = act.has(l, items);
              return (
                <button key={l.id} className="menu-item" data-testid="menu-list" aria-pressed={on} onClick={go(() => act.toggle(l, items))}>
                  <span className="menu-check">{on ? "✓" : ""}</span>
                  <span className="menu-grow">{l.name}</span>
                </button>
              );
            })}
          </div>
          <button className="menu-item" data-testid="menu-new-list" onClick={go(() => act.startNew(items))}>
            <span className="menu-check">+</span> New list…
          </button>
        </>
      )}
      {shot && (
        <>
          <div className="menu-sep" />
          <button className="menu-item" onClick={go(() => onEditVersions(shot))}>
            Edit versions…
          </button>
        </>
      )}
    </Popover>
  );
}
