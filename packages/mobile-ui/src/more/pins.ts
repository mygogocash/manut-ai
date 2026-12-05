// What pinning does, without the drawing (item 339, Gate G2 in docs/decisions/2026-12-05-mobile-redesign.md), so each rule is
// tested on its own (test/pins.test.ts): the tab bar holds at most two pinned items beside Home, Manut and More, and a third
// asks which to replace; the drawer holds at most twenty pinned chats, and a twenty-first is refused rather than pushing one out.
//
// The lists are what item 335c's store keeps (`pinnedTabs`, `pinnedIds`). Nothing here reaches a Mac or answers an ask: a pin is
// only where a person has put a shortcut on their own phone.
import { MAX_PINNED_IDS, MAX_PINNED_TABS, isPinnedId } from "../prefsSchema";

/** What asking to pin a tab comes to: it is pinned, it was pinned and now is not, or the bar is full and a person must say which
 *  of the two to replace. */
export type TabPin =
  | { readonly kind: "pinned"; readonly tabs: readonly string[] }
  | { readonly kind: "unpinned"; readonly tabs: readonly string[] }
  | { readonly kind: "choose"; readonly tabs: readonly string[] };

/** Pins `id`, or unpins it when it is pinned already (the same long press, or the same menu item, does both). A third asks. */
export function toggleTab(tabs: readonly string[], id: string): TabPin {
  if (tabs.includes(id)) return { kind: "unpinned", tabs: tabs.filter((t) => t !== id) };
  if (tabs.length >= MAX_PINNED_TABS) return { kind: "choose", tabs };
  return { kind: "pinned", tabs: [...tabs, id] };
}

/** Puts `id` where `out` was, so the other pin stays where it is. An `out` that is not pinned changes nothing. */
export function replaceTab(tabs: readonly string[], out: string, id: string): readonly string[] {
  if (!tabs.includes(out) || tabs.includes(id)) return tabs;
  return tabs.map((t) => (t === out ? id : t));
}

/** The id a chat is pinned by: its Mac's id and its own id, which the store's pattern allows only when both are plain. A chat
 *  whose ids are not is not offered a pin, so no word of a chat is ever stored. */
export function chatPinId(host: string, chat: string): string | null {
  const id = `${host}:${chat}`;
  return isPinnedId(id) ? id : null;
}

/** Pins a chat, or unpins it. The twenty-first is not pinned: the list says it is full instead of dropping an older pin. */
export function toggleChat(ids: readonly string[], id: string): { readonly ids: readonly string[]; readonly full: boolean } {
  if (ids.includes(id)) return { ids: ids.filter((i) => i !== id), full: false };
  if (ids.length >= MAX_PINNED_IDS) return { ids, full: true };
  return { ids: [...ids, id], full: false };
}

/** The pinned chats that are still there, in the order they were pinned: a chat a Mac no longer lists is left out of the
 *  drawer (its pin stays in the store until the person unpins it or the chat is back). */
export function pinnedChatsOf<T>(chats: readonly T[], ids: readonly string[], idOf: (chat: T) => string | null): T[] {
  const byId = new Map<string, T>();
  for (const chat of chats) {
    const id = idOf(chat);
    if (id !== null && !byId.has(id)) byId.set(id, chat);
  }
  return ids.flatMap((id) => {
    const chat = byId.get(id);
    return chat === undefined ? [] : [chat];
  });
}

/** How many pinned chats the drawer shows before See all. */
export const PINNED_SHOWN = 3;
