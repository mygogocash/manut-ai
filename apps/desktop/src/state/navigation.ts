// The places opened in this run (item 167k). Kept privately by each store, never in AppState or the saved resume snapshot.
// A place contains only navigation fields: replaying one cannot restore messages, an ask's answer, a draft or a preference.
import type { AppState, Ui } from "./types";

export interface Place {
  readonly selectedBot: string | null;
  readonly ui: Pick<Ui, "view" | "back" | "session" | "thread" | "settingsPage" | "automation" | "job" | "pluginsBot">;
}

function placeOf(s: AppState): Place | null {
  const { view, back, session, thread, settingsPage, automation, job, pluginsBot } = s.ui;
  if ((view === "chat" && !s.selectedBot) || (view === "session" && !session)) return null;
  return { selectedBot: s.selectedBot, ui: { view, back, session, thread, settingsPage, automation, job, pluginsBot } };
}

/** Hidden context is kept for a page's own return arrow, but does not make that page another visit. */
function samePlace(a: Place | null, b: Place | null): boolean {
  if (!a || !b) return a === b;
  if (a.ui.view !== b.ui.view) return false;
  switch (a.ui.view) {
    case "chat": return a.selectedBot === b.selectedBot && a.ui.thread === b.ui.thread;
    case "session": return a.ui.session === b.ui.session;
    case "settings": return a.ui.settingsPage === b.ui.settingsPage;
    case "automations": return a.ui.automation === b.ui.automation;
    case "plugins": return a.ui.pluginsBot === b.ui.pluginsBot;
    case "job": return a.ui.job === b.ui.job;
    default: return true;
  }
}

export function createNavigation() {
  let entries: Place[] = [];
  let at = -1;
  return {
    record(before: AppState, after: AppState): void {
      const from = placeOf(before);
      const to = placeOf(after);
      if (!to) return;
      if (samePlace(from, to)) {
        if (at >= 0 && samePlace(entries[at], to)) entries[at] = to;
        return;
      }
      if (at >= 0 && from && samePlace(entries[at], from)) entries[at] = from;
      if (at < 0 && from) entries.push(from);
      else entries = entries.slice(0, at + 1);
      entries.push(to);
      at = entries.length - 1;
    },
    move(step: -1 | 1): Place | null {
      const next = at + step;
      if (next < 0 || next >= entries.length) return null;
      at = next;
      return entries[at];
    },
    clear(): void {
      entries = [];
      at = -1;
    },
  };
}
