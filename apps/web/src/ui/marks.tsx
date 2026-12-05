import { useEffect, useState } from "react";
import { MarkIcon as Icon } from "@manut/ui-kit";

// The brand mark and the icons the shared mobile views draw too (check, broken link, cloud off) live in @manut/ui-kit
// (item 335b), so this app's link pages and @manut/mobile-ui read one copy. They keep their names here, beside the icons
// only this app draws.
export { BrandMark, BrokenLinkIcon, CheckIcon, CloudOffIcon } from "@manut/ui-kit";

export const ClockIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 5v3l2 1.5" />
  </Icon>
);
export const ChatIcon = () => (
  <Icon>
    <path d="M3 4.5A1.5 1.5 0 014.5 3h7A1.5 1.5 0 0113 4.5v5a1.5 1.5 0 01-1.5 1.5H7l-3 2.5V11h.5" />
  </Icon>
);
export const QrIcon = () => (
  <Icon>
    <rect x="2.5" y="2.5" width="4" height="4" rx="0.5" />
    <rect x="9.5" y="2.5" width="4" height="4" rx="0.5" />
    <rect x="2.5" y="9.5" width="4" height="4" rx="0.5" />
    <path d="M9.5 9.5h1.5v1.5M13.5 9.5v1M9.5 13.5h4" />
  </Icon>
);
export const StoreIcon = () => (
  <Icon>
    <path d="M2.5 6.5L3.5 3h9l1 3.5M3 6.5v6.5h10V6.5M2.5 6.5a1.8 1.8 0 003.6 0 1.8 1.8 0 003.8 0 1.8 1.8 0 003.6 0M6.5 13v-3h3v3" />
  </Icon>
);
/// A flag on its pole: the gate a phase has to pass.
export const FlagIcon = () => (
  <Icon>
    <path d="M3.5 14V2.5M3.5 3h8l-1.75 2.75L11.5 8.5h-8" />
  </Icon>
);

/// A page of lines: the record of who did what.
export const AuditIcon = () => (
  <Icon>
    <path d="M4.5 2.5h7a1 1 0 011 1v9a1 1 0 01-1 1h-7a1 1 0 01-1-1v-9a1 1 0 011-1zM6 6h4M6 8.5h4M6 11h2.5" />
  </Icon>
);

/// A bookmark: what the team keeps to remember.
export const MemoryIcon = () => (
  <Icon>
    <path d="M4.5 2.5h7a1 1 0 011 1v10L8 10.2 3.5 13.5v-10a1 1 0 011-1z" />
  </Icon>
);

/// Four tiles: every shop at once.
export const ShopsIcon = () => (
  <Icon>
    <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="0.8" />
    <rect x="9" y="2.5" width="4.5" height="4.5" rx="0.8" />
    <rect x="2.5" y="9" width="4.5" height="4.5" rx="0.8" />
    <rect x="9" y="9" width="4.5" height="4.5" rx="0.8" />
  </Icon>
);

/// A page with its corner turned and a few lines: what the team wrote, for the owner to read.
export const DraftIcon = () => (
  <Icon>
    <path d="M4.5 2.5h5l3 3v7.5a1 1 0 01-1 1h-7a1 1 0 01-1-1v-9.5a1 1 0 011-1zM9.5 2.5v3h3M6 8.5h4M6 11h3" />
  </Icon>
);

/// Two people: who can use Manut AI for a shop.
export const PeopleIcon = () => (
  <Icon>
    <circle cx="6" cy="6" r="2.2" />
    <path d="M2 13c.4-2.2 2-3.3 4-3.3s3.6 1.1 4 3.3M11 4.2a2 2 0 010 3.8M12 9.9c1.3.4 2 1.4 2.3 3.1" />
  </Icon>
);

/// Two ends of a chain joined by a bar: the sites the team signs in to and the machines it works on, kept connected.
export const ConnectionsIcon = () => (
  <Icon>
    <path d="M6.5 9.5l-1.8 1.8a2 2 0 01-2.8-2.8L3.7 6.7M9.5 6.5l1.8-1.8a2 2 0 012.8 2.8l-1.8 1.8M6.5 9.5l3-3" />
  </Icon>
);

/// Two arrows chasing each other round a loop: what the team does again on its own, at the same time each day, week or month.
export const RoutinesIcon = () => (
  <Icon>
    <path d="M3 8a5 5 0 018.5-3.5L13 6M13 3v3h-3M13 8a5 5 0 01-8.5 3.5L3 10M3 13v-3h3" />
  </Icon>
);

/// A toggle switch, on: the capabilities an operator turns on and off for every shop.
export const SwitchesIcon = () => (
  <Icon>
    <rect x="1.75" y="4.75" width="12.5" height="6.5" rx="3.25" />
    <circle cx="11" cy="8" r="1.75" />
  </Icon>
);

/// A coin with a baht-like B: what the AI team spends on language models.
export const SpendIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M6.75 5v6M6.75 5h1.75a1.5 1.5 0 010 3H6.75M6.75 8h2a1.5 1.5 0 010 3H6.75" />
  </Icon>
);

/// The viewer's light or dark setting, kept current while the page is open.
export function useColorScheme(): "light" | "dark" {
  const query = "(prefers-color-scheme: dark)";
  const read = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches
      ? "dark"
      : "light";
  const [scheme, setScheme] = useState<"light" | "dark">(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setScheme(media.matches ? "dark" : "light");
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute("data-t", scheme);
  }, [scheme]);
  return scheme;
}
