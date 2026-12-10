// Kit's words under a command, given to the core (item 221i). Main's page reads them (the session's folder, its keys, the project's settings
// and the command reader, `kitCardNow`), and a lane's own window may not: its bundle holds no command reader and a second reading would be
// a second source of truth. So this page gives the core, for each open ask of a lane, the line it draws under the command, once per ask and
// ask generation, through the shell's one command for it (`core_ask_says`, main's alone). The core keeps it, masked and bounded, as one line
// of the chat's journal, and the window draws it. These are words on a card: nothing here answers an ask or changes what an answer does.
import { kitCardNow, kitSaysLines } from "../code/KitCardParts";
import { isLaneChat } from "../code/laneStore";
import { getHost, type SessionHost } from "../sessions/host";
import { getSessions, type SessionsStore } from "../sessions/sessions";
import { getStore, type Store } from "../state/store";
import type { ApprovalItem } from "../state/types";

/** The asks remembered as given. Past it the oldest is forgotten, which can give one line again, and the core keeps the first only. */
export const SAYS_SENT_MAX = 500;
/** How many times a line that could not be given is tried again, one try for each change of the page's state, before it is left. */
export const SAYS_TRIES = 3;

export interface AskSaysDeps {
  readonly store: Pick<Store, "getState" | "subscribe">;
  readonly sessions: Pick<SessionsStore, "getState" | "chatKey">;
  readonly host: () => Pick<SessionHost, "askSays">;
  /** Kit's lines for an open ask of chat `key` as main's card draws them now; none when Kit's words do not cover it. */
  readonly reading: (key: string, item: ApprovalItem) => readonly string[];
}

const open = (i: ApprovalItem): boolean => !(i.resolved || i.expired || i.outdated);

/** Starts giving the lines; the returned function stops it and forgets what was given. */
export function startAskSays(d: AskSaysDeps): () => void {
  const given = new Map<string, number>();
  let queued = false;
  let stopped = false;
  const give = async (session: string, item: ApprovalItem, lines: readonly string[]): Promise<void> => {
    const key = `${session}\u0000${item.request_id}\u0000${item.ask_gen}`;
    // recorded before the call goes (rule 3), so a change that comes while it is out gives nothing a second time
    const tries = (given.get(key) ?? 0) + 1;
    given.delete(key);
    given.set(key, SAYS_TRIES + 1);
    while (given.size > SAYS_SENT_MAX) given.delete(given.keys().next().value as string);
    try {
      await d.host().askSays?.(session, item.request_id, item.ask_gen!, lines);
    } catch {
      // nothing is known to have been kept, so it is tried again at the next change, up to a limit
      if (!stopped && tries < SAYS_TRIES) given.set(key, tries);
      else if (!stopped) given.set(key, SAYS_TRIES + 1);
    }
  };
  const scan = () => {
    queued = false;
    if (stopped) return;
    const chats = d.store.getState().chats;
    for (const row of d.sessions.getState().list) {
      const key = d.sessions.chatKey(row.id);
      if (!isLaneChat(key)) continue;
      for (const item of chats[key]?.items ?? []) {
        // another workspace's ask is no part of a lane's view, and an ask with no generation from the core cannot be named
        if (item.kind !== "approval" || item.shop || typeof item.ask_gen !== "number" || !open(item)) continue;
        const sentKey = `${row.id}\u0000${item.request_id}\u0000${item.ask_gen}`;
        const was = given.get(sentKey);
        if (was !== undefined && was > SAYS_TRIES) continue;
        const lines = d.reading(key, item);
        if (lines.length > 0) void give(row.id, item, lines);
      }
    }
  };
  const unsubscribe = d.store.subscribe(() => {
    // one scan after a burst of changes, not one for each
    if (queued || stopped) return;
    queued = true;
    queueMicrotask(scan);
  });
  scan();
  return () => {
    stopped = true;
    unsubscribe();
    given.clear();
  };
}

/** Main's own start: the page's store and sessions, the host the page runs on, and Kit's reading as the card reads it. */
export function startMainAskSays(): () => void {
  if (!getHost().askSays) return () => {};
  const sessions = getSessions();
  return startAskSays({
    store: getStore(),
    sessions,
    host: getHost,
    reading: (key, item) => {
      const card = kitCardNow(key, item, sessions);
      return card ? kitSaysLines(card) : [];
    },
  });
}
