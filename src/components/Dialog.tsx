import { useEffect, type ReactNode } from "react";

export function Dialog({ title, onClose, children, wide, page, testId }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; page?: boolean; testId?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${page ? "is-page" : wide ? "is-wide" : ""}`} role="dialog" aria-label={title} data-testid={testId}>
        <header className="dialog-head">
          <span className="dialog-title">{title}</span>
          <button className="icon-btn" title="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}
