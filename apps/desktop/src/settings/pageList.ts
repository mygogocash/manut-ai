// Pure metadata for Settings' App pages (ids, labels, icons, groups, and hood placement), with zero page component
// imports. Kept apart from pages.ts so startup callers like the command palette (palette/registry.ts) can list every
// Settings page without pulling WorkflowsPage and the other 18 Settings views into the initial bundle (Perf Plan #9).
// src/app/lazyPages.test.tsx verifies that this list stays identical to pages.ts field-for-field.
import type { Key } from "../i18n";
import type { IconName } from "../ui/icons";

export interface PageMeta {
  id: string;
  label: Key;
  icon: IconName;
  where: "everyday" | "hood";
  group?: "you" | "shop" | "app";
}

export const PAGES_META: PageMeta[] = [
  { id: "general", label: "set.general", icon: "gear", where: "everyday", group: "you" },
  { id: "appearance", label: "set.appearance", icon: "eye", where: "everyday", group: "you" },
  { id: "shortcuts", label: "set.shortcuts", icon: "keyboard", where: "everyday", group: "you" },
  { id: "ai", label: "bai.page", icon: "sparkle", where: "everyday", group: "you" },
  { id: "voice", label: "set.voice", icon: "mic", where: "everyday", group: "you" },
  { id: "updates", label: "set.updates", icon: "rotate-cw", where: "everyday", group: "app" },
  { id: "remote", label: "set.remote", icon: "smartphone", where: "hood" },
  { id: "machines", label: "set.machines", icon: "hard-drive", where: "hood" },
  { id: "answers", label: "ans.page", icon: "message", where: "everyday", group: "shop" },
  { id: "sharing", label: "shr.page", icon: "globe", where: "everyday", group: "shop" },
  { id: "terminal", label: "set.terminal", icon: "terminal", where: "hood" },
  { id: "code", label: "codevisit.settings", icon: "laptop", where: "hood" },
  { id: "providers", label: "set.providers", icon: "cube", where: "hood" },
  { id: "computer", label: "set.computer", icon: "monitor", where: "hood" },
  { id: "worktrees", label: "set.worktrees", icon: "folder", where: "hood" },
  { id: "source", label: "set.source", icon: "git-branch", where: "hood" },
  { id: "artifacts", label: "set.artifacts", icon: "link", where: "hood" },
  { id: "mcp", label: "set.mcp", icon: "plug", where: "hood" },
  { id: "workflows", label: "set.workflows", icon: "nodes", where: "hood" },
  { id: "developer", label: "set.developer", icon: "code", where: "hood" },
  { id: "report", label: "set.report", icon: "flag", where: "hood" },
];

export const EVERYDAY_PAGES: PageMeta[] = PAGES_META.filter((p) => p.where === "everyday");
export const HOOD_PAGES: PageMeta[] = PAGES_META.filter((p) => p.where === "hood");
export const APP_PAGES: PageMeta[] = [...EVERYDAY_PAGES, ...HOOD_PAGES];
export const inHood = (id: string): boolean => HOOD_PAGES.some((p) => p.id === id);

/** The icons of the entries that are not App pages: the team's list, the workspace's people, its permission for
 *  cloud work, the helpers' devices (Security), Plan and usage, Your data, and "Under the hood". */
export const LIST_ICON = {
  bots: "grid",
  people: "users",
  consent: "shield-check",
  security: "lock",
  plan: "receipt",
  data: "database",
  hood: "wrench",
} as const satisfies Record<string, IconName>;
