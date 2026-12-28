// The team as it is this moment (items 381a and 382a): who is on it, what each is doing, whether that can still be seen, and where a press on
// one of them leads. The side menu's rows, Home's sentence and Home's At work now (item 382c) all come from here, so they never tell different
// things of one member and never open different places for them. What a member is doing is teamRows.ts's to say; this file says what that
// reading rests on.
import { useConnection } from "../app/connection";
import { helpedShop } from "../lib/shops";
import { memberRoute } from "../palette/registry";
import { setActiveCharacterId } from "../runtime/characters";
import { chatRoute, selectSidebarBots, useStore, type Actions, type AppState } from "../state/store";
import type { JobList } from "./jobList";
import { useSharedPause } from "./pauseShared";
import { clearSpecialistOrigin, openSpecialistPath, type SpecialistPathOrigin } from "./specialistPath";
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
 *  helps here and has no such page to open (palette/registry.ts `memberRoute`). `from` is the line of a chat that named them, which their page
 *  then offers the way back to. */
export function openMember(s: AppState & Actions, who: { readonly id: string; readonly lead: boolean }, from?: Omit<SpecialistPathOrigin, "gen" | "shopId">): void {
  const shop = s.shops.current;
  if (who.lead) {
    setActiveCharacterId(shop ?? "", null);
    // a press before the team was read waits for it, and one after a failed read asks for it again (state/createStore.ts `openManut`)
    s.openManut();
    return;
  }
  const helping = !!helpedShop(s.shops);
  if (from && !helping) openSpecialistPath({ ...from, shopId: shop });
  else clearSpecialistOrigin(shop);
  memberRoute(helping, { page: s.openMemberPage, chat: (bot) => void s.selectBot(bot) })(who.id);
}

/** Opens what a member at work is on: the job their line names, beside the page shown, or the chat their turn runs in. With only the runtime's
 *  word that they work it opens the member, as their name does everywhere. Whom Manut talks as stays as it is: this looks on, it asks nothing. */
export function watchMember(s: AppState & Actions, r: Pick<TeamRow, "name" | "lead" | "doing">): void {
  if (r.doing && "job" in r.doing) {
    s.openJob(r.doing.job);
    return;
  }
  // a chat of their own for one thing asked knows how it is opened; their main chat has no route
  const own = r.doing && chatRoute(r.doing.chat);
  if (own) own.open();
  else if (r.doing) void s.selectBot(r.name);
  else if (r.lead) s.openManut();
  else openMember(s, { id: r.name, lead: false });
}
