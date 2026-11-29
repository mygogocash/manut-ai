import { getStore } from "../state/store";
import { getSessions } from "../sessions/sessions";
import { chatRoute } from "../state/chatRoutes";
import { getDraft, onDraftChange, setDraft } from "../app/drafts";
import { runtimeKind } from "../runtime";
import { folderName } from "../sessions/agents";
import { pickTitle } from "../sessions/titles";
import { shellBridge, type Registration, assignment } from "./bridge";
import { bindLaneOwner, type LaneAccess } from "./laneOwner";

/** Existing main-owned paths, with a lane id instead of selectedBot or ui.session. */
export function ownerLaneAccess(): LaneAccess {
  const store = getStore();
  const sessions = getSessions();
  const keyOf = (laneId: string) => {
    const rec = sessions.getState().list.find((r) => r.id === laneId);
    return rec?.lane && rec.view !== "terminal" ? sessions.chatKey(laneId) : null;
  };
  return {
    scope: () => JSON.stringify([runtimeKind(), store.getState().shops.current]),
    read: ({ laneId }) => {
      const key = keyOf(laneId);
      const rec = sessions.getState().list.find((r) => r.id === laneId);
      return key && rec ? { title: pickTitle(rec, folderName(rec.cwd)).title, draft: getDraft(key), shop: store.getState().shops.current, items: store.getState().chats[key]?.items ?? [] } : null;
    },
    subscribe: (wake) => {
      const off = [store.subscribe(wake), sessions.subscribe(wake), onDraftChange(wake)];
      return () => off.forEach((fn) => fn());
    },
    draft: ({ laneId }, text) => { const key = keyOf(laneId); if (!key) throw new Error("lane_unavailable"); setDraft(key, text); },
    send: ({ laneId }, text) => sessions.send(laneId, text),
    interrupt: async ({ laneId }) => {
      const key = keyOf(laneId);
      const route = key ? chatRoute(key) : null;
      if (!route) throw new Error("lane_unavailable");
      await route.interrupt();
    },
  };
}

let active = false;
/** 163f passes the native registration here after creating its fixed secondary. */
export async function bindOwnerLane(role: Registration) {
  if (active || role.role !== "secondary" || role.lifecycle !== "ready") throw new Error("lane_assignment_unavailable");
  active = true;
  try {
    const binding = await bindLaneOwner(assignment(role), shellBridge, ownerLaneAccess());
    return { ...binding, stop() { binding.stop(); active = false; } };
  } catch (error) { active = false; throw error; }
}
