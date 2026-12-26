// Slot registry. Feature folders plug into the shell by adding a `<folder>/<name>.slot.tsx` file:
//
//   import type { SlotProps } from "../features";           // path relative to your file
//   export const slot = "activity";                           // one SlotName
//   export default function Activity(props: SlotProps["activity"]) { … }
//
// The shell renders a slot only when one is registered, else a plain fallback. Nobody edits this
// file after the shell node: add a slot file instead. Slot components may also call useStore().
import type { ComponentType } from "react";
import type { Bot } from "./lib/protocol";
import type { ActivityItem, ApprovalItem, Chat, ClarifyItem, RoutineItem } from "./state/store";

type SlotName =
  | "activity"
  | "cards"
  | "detailsPanel"
  | "headerPlaces"
  | "modelPicker"
  | "settings"
  | "addBot"
  | "routineLine";

/** Timeline: the one activity line of a turn. `live` = this is the running turn (`chat.turn`). `waiting` = that turn waits on a card of
 *  its own (item 167b): nothing is being worked on, so the line has no spinner and no shimmer. */
export interface ActivitySlotProps {
  bot: string;
  item: ActivityItem;
  live: boolean;
  waiting?: boolean;
}
/** Timeline: an approval or clarify request (switch on `item.kind`). */
export interface CardsSlotProps {
  bot: string;
  item: ApprovalItem | ClarifyItem;
}
/** Timeline: one line for a `routine.ran` row. */
export interface RoutineLineSlotProps {
  bot: string;
  item: RoutineItem;
}
/** Right column (300px when `ui.panelOpen`). Always mounted while a bot is selected; the column animates. */
interface DetailsPanelSlotProps {
  bot: Bot;
  open: boolean;
  onClose: () => void;
}
/** Header, right after the bot name ("3 other places" chip). Click should call `togglePanel()`. */
interface HeaderPlacesSlotProps {
  bot: Bot;
}
/** The model | reasoning pill and its popover. Render a single root element. */
interface ModelPickerSlotProps {
  bot: Bot;
  /** The bot's main chat (model/provider/reasoning come from `chat.open` and `chat.set_model`). */
  chat: Chat | undefined;
  /** In the chat box (item 85f): a quiet button whose menu opens above the box, as the box's own controls. */
  inBox?: boolean;
  /** The chat whose box it stands in, by its key, where that is a chat of its own and not the bot's main chat. */
  chatKey?: string;
}
/** Main column when `ui.view === "settings"`, below the "Settings" header. */
interface SettingsSlotProps {
  page: string;
  onClose: () => void;
}
/** Popover from the sidebar `+`. Rendered only while open, inside a `position: relative` wrapper. */
interface AddBotSlotProps {
  onClose: () => void;
  /** Connect over SSH was picked: the popover closes and the sidebar opens the confirm card (it outlives the popover). */
  onSsh?: () => void;
}

export interface SlotProps {
  activity: ActivitySlotProps;
  cards: CardsSlotProps;
  detailsPanel: DetailsPanelSlotProps;
  headerPlaces: HeaderPlacesSlotProps;
  modelPicker: ModelPickerSlotProps;
  settings: SettingsSlotProps;
  addBot: AddBotSlotProps;
  routineLine: RoutineLineSlotProps;
}

export type Slots = { [K in SlotName]?: ComponentType<SlotProps[K]> };

const SLOT_NAMES: readonly SlotName[] = [
  "activity",
  "cards",
  "detailsPanel",
  "headerPlaces",
  "modelPicker",
  "settings",
  "addBot",
  "routineLine",
];

interface SlotModule {
  slot?: unknown;
  default?: unknown;
}

/** Builds the registry from `{ path: module }`. Unknown names and missing defaults are skipped with a warning. */
function collectSlots(modules: Record<string, SlotModule>): Slots {
  const out: Record<string, unknown> = {};
  for (const path of Object.keys(modules).sort()) {
    const m = modules[path];
    const name = m.slot as SlotName;
    if (!SLOT_NAMES.includes(name) || typeof m.default !== "function") {
      console.warn(`[manut] ${path}: needs \`export const slot: SlotName\` and a default component`);
      continue;
    }
    if (out[name]) console.warn(`[manut] slot "${name}" registered twice; ${path} wins`);
    out[name] = m.default;
  }
  return out;
}

// Settings.slot.tsx is excluded from the eager startup glob because Settings opens only on demand (SettingsView.tsx
// loads it lazily via React.lazy, keeping Settings and all 19 Settings sub-pages out of the first-render bundle; Perf Plan #9).
export const slots: Slots = collectSlots(
  import.meta.glob<SlotModule>(["./**/*.slot.tsx", "!./settings/Settings.slot.tsx"], { eager: true }),
);
