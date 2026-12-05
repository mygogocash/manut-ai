// The frame's icons, drawn from the redesign's own set (docs/design/redesign/flows/src/mk.py, `IC`), on its 24-unit grid
// and in the stroke of the text around them. Each is a picture beside words or a button's only content: the button then
// carries the name (`aria-label`), and the picture is hidden from screen readers.
import type { ReactNode } from "react";

function Icon({ children, size = 22 }: { children: ReactNode; size?: number }) {
  return (
    <svg className="pf-ic" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const MenuIcon = () => (
  <Icon>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icon>
);

export const NewChatIcon = () => (
  <Icon>
    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" />
  </Icon>
);

export const NeedsIcon = () => (
  <Icon size={20}>
    <path d="M4 13h4l2 3h4l2-3h4M5 5h14l1 8v6H4v-6Z" />
  </Icon>
);

export const MoreIcon = () => (
  <Icon size={20}>
    <rect x="4" y="4" width="6" height="6" rx="1.5" />
    <rect x="14" y="4" width="6" height="6" rx="1.5" />
    <rect x="4" y="14" width="6" height="6" rx="1.5" />
    <rect x="14" y="14" width="6" height="6" rx="1.5" />
  </Icon>
);

export const LockIcon = () => (
  <Icon size={18}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </Icon>
);

export const StopIcon = () => (
  <Icon size={18}>
    <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />
  </Icon>
);

/** Home, the shell's first tab (item 336). */
export const HomeIcon = () => (
  <Icon>
    <path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1Z" />
  </Icon>
);

/** Back, where a page was opened from another (item 336). */
export const BackIcon = () => (
  <Icon>
    <path d="M15 5l-7 7 7 7" />
  </Icon>
);

export const CloseIcon = () => (
  <Icon>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);

export const SearchIcon = () => (
  <Icon size={20}>
    <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4" />
  </Icon>
);

export const InfoIcon = () => (
  <Icon>
    <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5M12 8h.01" />
  </Icon>
);

export const ChevronIcon = () => (
  <Icon size={16}>
    <path d="m9 6 6 6-6 6" />
  </Icon>
);

export const SettingsIcon = () => (
  <Icon>
    <path d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM19 12l1.6-1.2-1.6-2.8-1.9.6a7 7 0 0 0-1.5-.9L15.3 5H12.7l-.3 1.7a7 7 0 0 0-1.5.9l-1.9-.6L7.4 9.8 9 12l-1.6 2.2 1.6 2.8 1.9-.6a7 7 0 0 0 1.5.9l.3 1.7h2.6l.3-1.7a7 7 0 0 0 1.5-.9l1.9.6 1.6-2.8Z" />
  </Icon>
);
