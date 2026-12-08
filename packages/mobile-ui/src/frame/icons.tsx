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


// The composer's + (item 343), which opens the sheet that attaches a text file.
export const PlusIcon = () => (
  <Icon>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

/** Your Mac, a tile of More (item 339). */
export const MacIcon = () => (
  <Icon size={26}>
    <rect x="3.5" y="5" width="17" height="11" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </Icon>
);

/** Workspaces, a tile of More on `/app/` (item 339). */
export const WorkspaceIcon = () => (
  <Icon size={26}>
    <path d="M4 9l8-5 8 5v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z" />
    <path d="M9 20v-6h6v6" />
  </Icon>
);

export const SearchIcon = () => (
  <Icon size={20}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4 4" />
  </Icon>
);

export const GearIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8" />
  </Icon>
);

export const PinIcon = () => (
  <Icon size={18}>
    <path d="M9 4h6l-1 6 3 3v1.5H7V13l3-3Zm3 10.5V20" />
  </Icon>
);

export const AccountIcon = () => (
  <Icon size={20}>
    <circle cx="12" cy="9" r="3.5" />
    <path d="M5 20c.8-3.6 3.4-5.5 7-5.5s6.2 1.9 7 5.5" />
  </Icon>
);

export const DotsIcon = () => (
  <Icon size={20}>
    <circle cx="6" cy="12" r="1.2" fill="currentColor" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    <circle cx="18" cy="12" r="1.2" fill="currentColor" />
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

/** Scheduled, a tile of More on `/app/` (item 344a): a clock. */
export const ScheduledIcon = () => (
  <Icon size={26}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
);

/** Customize, a tile of More on `/app/` (item 344a): two sliders. */
export const CustomizeIcon = () => (
  <Icon size={26}>
    <path d="M5 8h14M5 16h14" />
    <circle cx="9" cy="8" r="2.2" />
    <circle cx="15" cy="16" r="2.2" />
  </Icon>
);

// The composer's send button (item 338): an arrow up, the way a message leaves.
export const SendIcon = () => (
  <Icon>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Icon>
);

/** The microphone, on the composer's and Home's pill (item 346b). */
export const MicIcon = () => (
  <Icon>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </Icon>
);

/** Voice, Home's top right: a few bars, as a voice's level. */
export const VoiceIcon = () => (
  <Icon>
    <path d="M5 10v4M9 7v10M13 4v16M17 8v8M21 11v2" />
  </Icon>
);

/** Call, the Manut chat's top right. */
export const CallIcon = () => (
  <Icon>
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A15 15 0 0 1 4 5a1 1 0 0 1 1-1Z" />
  </Icon>
);

/** Share, an open cloud chat's top right for its owner (item 331d): a box with an arrow leaving it. */
export const ShareIcon = () => (
  <Icon>
    <path d="M12 15V3M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />
  </Icon>
);
