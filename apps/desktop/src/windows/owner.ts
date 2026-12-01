import { settleApprovalOutcome } from "../chat/cards/respond";
import { isLaneChat } from "../code/laneStore";
import { t } from "../i18n";
import { getDraft, onDraftChange, setDraft } from "../app/drafts";
import { runtimeKind } from "../runtime";
import { chatRoute } from "../state/chatRoutes";
import { askOpen } from "../state/selectors";
import { getStore, type Store } from "../state/store";
import type { ApprovalItem, ChatItem } from "../state/types";
import { folderName } from "../sessions/agents";
import { getSessions, type SessionsStore } from "../sessions/sessions";
import { pickTitle } from "../sessions/titles";
import { holdAsks } from "./askDisplay";
import { assignment, openSecondary, shellBridge, type Registration } from "./bridge";
import { bindLaneOwner, type LaneAccess } from "./laneOwner";
import { bindTerminalOwner } from "./terminalBinding";
import { createTerminalMover, type TerminalMover } from "./terminalMove";

const NONE: readonly ChatItem[] = Object.freeze([]);

/** The paths the main window already uses to read, write and stop a lane, reached by the lane's id alone. Reading the lane's chat
 *  is by the session's own key, so the chat in view (`ui.session`) and the selected bot never decide which lane is meant. A lane
 *  is a coding session that runs as a chat (`isLaneChat`): a session in a terminal or a Hermes folder chat is not one. */
export function ownerLaneAccess(store: Store = getStore(), sessions: SessionsStore = getSessions()): LaneAccess {
  const keyOf = (laneId: string): string | null => {
    const key = sessions.chatKey(laneId);
    return isLaneChat(key) ? key : null;
  };
  return {
    scope: () => JSON.stringify([runtimeKind(), store.getState().shops.current]),
    read: ({ laneId }) => {
      const key = keyOf(laneId);
      const rec = sessions.getState().list.find((r) => r.id === laneId);
      if (!key || !rec) return null;
      const state = store.getState();
      return { title: pickTitle(rec, folderName(rec.cwd)).title, draft: getDraft(key), shop: state.shops.current, items: state.chats[key]?.items ?? NONE };
    },
    subscribe: (wake) => {
      const off = [store.subscribe(wake), sessions.subscribe(wake), onDraftChange(wake)];
      return () => off.forEach((fn) => fn());
    },
    draft: ({ laneId }, text) => {
      const key = keyOf(laneId);
      if (!key) throw new Error("lane_unavailable");
      setDraft(key, text);
    },
    // the one send the composer reaches: held while a turn runs, as it is there
    send: ({ laneId }, text) => sessions.send(laneId, text),
    interrupt: async ({ laneId }) => {
      const key = keyOf(laneId);
      const route = key ? chatRoute(key) : undefined;
      if (!route) return false;
      await route.interrupt();
      return true;
    },
    // The ask as this lane's chat holds it now, which is what an answer from the window is judged against, never its own copy.
    ask: ({ laneId }, itemId) => {
      const key = keyOf(laneId);
      if (!key) return null;
      const state = store.getState();
      const items = state.chats[key]?.items ?? NONE;
      const item = items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === itemId);
      return item ? { item, shop: state.shops.current, open: askOpen(items as ChatItem[], item) } : null;
    },
    // The one settlement entry the card, Home, a notification and the phone use: this adds a surface to it, and nothing else.
    settle: async ({ laneId }, item, choice, how) => {
      const key = keyOf(laneId);
      if (!key) return { kind: "refused", why: "not_taken", words: t("card.notTaken") };
      return settleApprovalOutcome(store, key, item, choice, undefined, { from: "window", ...how });
    },
    hold: ({ laneId }) => {
      const key = keyOf(laneId);
      return key ? holdAsks(key) : () => {};
    },
  };
}

let active = false;
/** The shell's own registration of a secondary is passed here by 163g's open action, which gets it from `windows_open_secondary` (163f,
 *  the command that makes the fixed window): no page calls either yet. One binding at a time, since the shell has one secondary. */
// @public Item 163d deliberately exposes this entry for the upcoming secondary-window registration.
export async function bindOwnerLane(role: Registration) {
  if (active || role.role !== "secondary" || role.lifecycle !== "ready") throw new Error("lane_assignment_unavailable");
  active = true;
  try {
    const binding = await bindLaneOwner(assignment(role), shellBridge, ownerLaneAccess());
    return {
      ...binding,
      stop() {
        binding.stop();
        active = false;
      },
    };
  } catch (error) {
    active = false;
    throw error;
  }
}

let mover: TerminalMover | null = null;
/** The one place a session terminal is moved to the second window and back (item 163j): the sessions store's owner of the terminal, the
 *  shell's command that makes the window, and the binding that carries the display. The entry that asks, and tells the person why a
 *  terminal cannot move, is 163n's: no page calls this yet. */
// @public Item 163j deliberately exposes this entry for the item that enables the second window for a person.
export function ownerTerminalMover(sessions: SessionsStore = getSessions()): TerminalMover {
  return (mover ??= createTerminalMover({
    owner: (id) => sessions.terminalOwner(id),
    open: openSecondary,
    bind: (role, owner, options) => bindTerminalOwner(assignment(role), shellBridge, owner, options),
  }));
}
