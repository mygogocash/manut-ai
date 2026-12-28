// The team as it is this moment (items 381a and 382a): who is on it, what each is doing, whether that can still be seen, and where a press on
// one of them leads. The side menu's rows and Home's sentence both come from here, so the two never tell different things of one member and
// never open different places for them. What a member is doing is teamRows.ts's to say; this file says what that reading rests on.
import { useConnection } from "../app/connection";
import { helpedShop } from "../lib/shops";
import { memberRoute } from "../palette/registry";
import { setActiveCharacterId } from "../runtime/characters";
import { selectSidebarBots, useStore, type Actions, type AppState } from "../state/store";
import type { JobList } from "./jobList";
import { useSharedPause } from "./pauseShared";
import { clearSpecialistOrigin } from "./specialistPath";
import { teamRows, type TeamRow } from "./teamRows";

export interface TeamNow {
  /** Manut and the listed members, in the list's own order */
  readonly members: TeamRow[];
  /** how the read of the members stands */
  readonly read: AppState["botsRead"];
  /** the members were read and what they are doing was not, with a connection to try again on */
  readonly jobsFailed: boolean;
  /** the connection has been gone for more than a moment (app/connection.ts), so what is held is how things stood then */
  readonly lost: boolean;
  /** the rows follow the runtime */
  readonly live: boolean;
  /** what is known of Pause everyone; null while nobody has read it */
  readonly pause: ReturnType<typeof useSharedPause>;
}

/** The team of the workspace shown. `lead` is the member whose chat is Manut's (`homeBot`), who has a row whoever the list names, since it is
 *  the way to that chat. `list` is the runtime's jobs as the caller read them. */
export function useTeamNow(lead: string | null, list: Pick<JobList, "jobs" | "read">): TeamNow {
  const s = useStore();
  const conn = useConnection();
  const pause = useSharedPause(s.shops.current);
  const lost = conn.offline || conn.trouble;
  const live = conn.open && !lost;
  // With the connection gone, a read still on its way is one that will not come.
  const read = s.botsRead === "pending" && lost ? "failed" : s.botsRead;
  const listed = selectSidebarBots(s);
  const unlisted = listed.some((b) => b.name === lead) ? undefined : s.bots.find((b) => b.name === lead);
  const members = teamRows(s, {
    members: unlisted ? [unlisted, ...listed] : listed,
    jobs: list.jobs,
    jobsRead: list.read,
    pausedSince: pause?.paused ? pause.since : null,
    pausedMembers: pause?.pausedMembers,
  });
  return { members, read, jobsFailed: read === "read" && list.read === "failed" && live, lost, live, pause };
}

/** Opens a member: Manut's own chat, with Manut answering as Manut, and anyone else's page on My team, or their chat for a person who only
 *  helps here and has no such page to open (palette/registry.ts `memberRoute`). */
export function openMember(s: AppState & Actions, who: { readonly id: string; readonly lead: boolean }): void {
  const shop = s.shops.current;
  if (who.lead) {
    setActiveCharacterId(shop ?? "", null);
    // a press before the team was read waits for it, and one after a failed read asks for it again (state/createStore.ts `openManut`)
    s.openManut();
    return;
  }
  clearSpecialistOrigin(shop);
  memberRoute(!!helpedShop(s.shops), { page: s.openMemberPage, chat: (bot) => void s.selectBot(bot) })(who.id);
}
