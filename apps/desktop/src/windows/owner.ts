import { isLaneChat } from "../code/laneStore";
import { getDraft, onDraftChange, setDraft } from "../app/drafts";
import { runtimeKind } from "../runtime";
import { chatRoute } from "../state/chatRoutes";
import { getStore, type Store } from "../state/store";
import type { ChatItem } from "../state/types";
import { folderName } from "../sessions/agents";
import { getSessions, type SessionsStore } from "../sessions/sessions";
import { pickTitle } from "../sessions/titles";
import { assignment, shellBridge, type Registration } from "./bridge";
import { bindLaneOwner, type LaneAccess } from "./laneOwner";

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
  };
}

let active = false;
/** The shell's own registration of a secondary is passed here by 163f, after it has made the fixed window: this item makes none, so
 *  nothing calls it yet. One binding at a time, since the shell has one secondary. */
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
