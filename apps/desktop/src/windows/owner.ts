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
import { assignment, shellBridge, type Registration, type WindowBridge } from "./bridge";
import { bindLaneOwner, type LaneAccess } from "./laneOwner";

const NONE: readonly ChatItem[] = Object.freeze([]);

/** The paths the main window already uses to read, write and stop a lane, reached by the lane's id alone. Reading the lane's chat
 *  is by the session's own key, so the chat in view (`ui.session`) and the selected bot never decide which lane is meant. A lane
 *  is a coding session that runs as a chat (`isLaneChat`): a session in a terminal or a Hermes folder chat is not one. */
export function ownerLaneAccess(store: Store = getStore(), sessions: SessionsStore = getSessions(), hooks: OwnerHooks = {}): LaneAccess {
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
    send: async ({ laneId }, text) => {
      const sent = await sessions.send(laneId, text);
      // Sending uses the draft up, as the main window's box clears itself on Send: while the lane is in a window main's box is not
      // drawn to do it. A draft that is not the text just sent is the person's newer words and stays. Were the window to go before
      // it cleared its own copy, the draft would otherwise come back to main as a message that had already gone.
      const key = keyOf(laneId);
      if (sent && key && getDraft(key) === text) setDraft(key, "");
      return sent;
    },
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
    ...(hooks.requestReturn ? { requestReturn: () => hooks.requestReturn!() } : {}),
  };
}

/** What the display's state machine (display.ts) lends the binding: the one thing a window may ask of it that is not about the lane's
 *  own words, which is to be given back. */
export interface OwnerHooks {
  requestReturn?: () => void;
}

let active = false;
/** The shell's own registration of a secondary is passed here by the display's open (display.ts, item 163g), which gets it from
 *  `windows_open_secondary` (163f, the command that makes the fixed window): nothing else calls it. One binding at a time, since the
 *  shell has one secondary. `deps` stand in for the shell and the lane's access in a test. */
export async function bindOwnerLane(role: Registration, hooks: OwnerHooks = {}, deps: { bridge?: WindowBridge; access?: LaneAccess } = {}) {
  if (active || role.role !== "secondary" || role.lifecycle !== "ready") throw new Error("lane_assignment_unavailable");
  active = true;
  try {
    const binding = await bindLaneOwner(assignment(role), deps.bridge ?? shellBridge, deps.access ?? ownerLaneAccess(undefined, undefined, hooks));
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
