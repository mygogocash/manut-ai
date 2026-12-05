import type { ReactNode } from "react";

/// The console's own icons, drawn on the same 16 point grid and with the same stroke as `ui/marks.tsx` (the `.ic` class sets the
/// size, the stroke and `currentColor`). They are decoration: each is hidden from a screen reader, and every control that holds
/// one has its words beside it.
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
      {children}
    </svg>
  );
}

/// A chevron that points up. The table's sort buttons turn it over for a descending sort (`[aria-sort="descending"]` in the kit's
/// stylesheet), and leave it faint on a column that is not sorted.
export const SortIcon = () => (
  <Icon>
    <path d="M4 10l4-4 4 4" />
  </Icon>
);

export const SearchIcon = () => (
  <Icon>
    <circle cx="7" cy="7" r="4.25" />
    <path d="M10.25 10.25L13.5 13.5" />
  </Icon>
);

export const ArrowLeftIcon = () => (
  <Icon>
    <path d="M13 8H3.5M7 4.5L3.5 8 7 11.5" />
  </Icon>
);
