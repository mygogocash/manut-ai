// What a thread is, in words, where the runtime says (item 102l-2, updated in item 383c4d): Recents holds chats alone
// now, so a chat needs no kind badge; only the team's work on a task keeps "Team's work" so nobody mistakes it for a chat.
import { t } from "../i18n";
import type { ThreadRow } from "./types";

/** "Team's work" for a Connected task row; null for chats and unmarked threads. */
export function kindWord(kind: ThreadRow["kind"]): string | null {
  if (kind === "task") return t("thread.kind.task");
  return null;
}
