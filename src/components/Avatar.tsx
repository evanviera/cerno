/** Person colors are user content (one per person), shown unless Quiet mode is on. Same set as Atrium. */
const PERSON_COLORS = ["#5b7fbf", "#4f9a86", "#a8744f", "#8a6fb3", "#b0626e", "#6d8f4a", "#4f8aa8", "#a06a9c"]; // brand-ignore: person colors

export function personColor(id: string): string {
  const n = parseInt(id.replace(/[^0-9a-f]/gi, "").slice(0, 4) || "0", 16);
  return PERSON_COLORS[n % PERSON_COLORS.length];
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function Avatar({ name, id, small }: { name: string; id: string; small?: boolean }) {
  return (
    <span className={`avatar${small ? " small" : ""}`} style={{ "--person": personColor(id) } as React.CSSProperties} aria-hidden>
      {initials(name)}
    </span>
  );
}
