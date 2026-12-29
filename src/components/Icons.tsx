/** Small line icons for the list on the left. */
function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const Pencil = () => <Icon d="M10.8 2.8l2.4 2.4L5.6 12.8l-3.1.7.7-3.1z" />;
export const Filters = () => <Icon d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" />;
export const Plus = () => <Icon d="M8 3.5v9M3.5 8h9" />;
export const Cross = () => <Icon d="M4.5 4.5l7 7M11.5 4.5l-7 7" />;
export const Chevron = () => <Icon d="M4.5 6.5L8 10l3.5-3.5" />;
export const Download = () => <Icon d="M8 2.5v7M5 6.8l3 3 3-3M3 13h10" />;
