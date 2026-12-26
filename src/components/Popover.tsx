import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface Point {
  x: number;
  y: number;
}

/** Where a right-click was, or just under the element when it came from the keyboard. */
export function pointOf(e: { clientX: number; clientY: number; currentTarget: Element }): Point {
  const box = e.currentTarget.getBoundingClientRect();
  return { x: e.clientX || box.left + 16, y: e.clientY || box.bottom };
}

export const below = (el: Element): Point => {
  const box = el.getBoundingClientRect();
  return { x: box.left, y: box.bottom + 4 };
};

/** A menu or a small panel at a point of the window, kept inside it. Esc and a
 *  click elsewhere close it, ↑↓ move through it, and shortcuts wait meanwhile.
 *  It sits outside the side panel, which keeps its dark colors in light themes. */
export function Popover({ at, onClose, children, className, testId, label }: { at: Point; onClose: () => void; children: ReactNode; className?: string; testId?: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - el.offsetHeight - 8))}px`;
  });

  useEffect(() => {
    const before = document.activeElement;
    ref.current?.querySelector("button")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") close.current();
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
      const next = all.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1);
      all[(next + all.length) % all.length]?.focus();
    };
    // The button that opened it (data-popover) closes it itself.
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.("[data-popover][aria-expanded=true]") && close.current();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onDown, true);
      // Give the focus back, unless a field took it.
      if (before instanceof HTMLElement && document.activeElement === document.body) before.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div ref={ref} className={`menu popover ${className ?? ""}`} role="dialog" aria-label={label} data-testid={testId}>
      {children}
    </div>,
    document.body,
  );
}
