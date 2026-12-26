// Shared row actions for a chat, whether its menu opens from Recents (Sidebar.tsx) or from the open chat's own
// header (ThreadChat.tsx, item 383c4d): Delete…, Rename, why Rename is unavailable, and Copy link are built once here
// so both places offer the exact same choices and never drift apart.
import { chatLinkUrl } from "../chat/chatLink";
import { t } from "../i18n";
import type { ConversationRef } from "../threads/removeAsk";
import { canRemove, canRename, type ThreadRow } from "../threads/types";
import type { RenameLine } from "./RowMenu";

export interface ChatRowActions {
  readonly remove?: ConversationRef;
  readonly rename?: (title: string) => Promise<string | void>;
  readonly renameWhy?: string;
  readonly copyLink?: string;
}

/** Builds a chat's menu actions (`remove`, `rename`, `renameWhy`, `copyLink`) from its row metadata and workspace origin. */
export function chatRowActions(input: {
  readonly bot: string;
  readonly thread: string;
  readonly title: string;
  readonly kind?: ThreadRow["kind"];
  readonly link?: ThreadRow["link"];
  readonly origin: string | null;
  readonly renameThread: (bot: string, thread: string, title: string) => Promise<string | void>;
}): ChatRowActions {
  const { bot, thread, title, kind, link, origin, renameThread } = input;
  const row = { kind };
  const url = origin && link ? chatLinkUrl(origin, link) : null;
  return {
    ...(canRemove(row) ? { remove: { bot, thread, title } } : {}),
    ...(canRename(row) ? { rename: (next: string) => renameThread(bot, thread, next) } : { renameWhy: t("row.renameTask") }),
    ...(url ? { copyLink: url } : {}),
  };
}

/** Builds the `rename` prop for `useRowMenu` from a row's rename handler, unavailability reason, connection state, and start callback. */
export function renameLineFor(
  rename: ((title: string) => Promise<string | void>) | undefined,
  renameWhy: string | undefined,
  offline: boolean,
  open: () => void,
): RenameLine | undefined {
  if (rename) return offline ? { why: t("row.needsConnection") } : { open };
  return renameWhy ? { why: renameWhy } : undefined;
}
