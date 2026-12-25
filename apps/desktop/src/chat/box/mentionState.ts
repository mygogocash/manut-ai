// What each member is doing, in the `@` list (the flow's "A list of members with faces and what each is doing"). The words are the Team
// page's own, so a member never has two names for one state; this file holds only the table and the one rule about a paused member.
import { t, type Key } from "../../i18n";
import type { MemberStatus } from "../../pages/team";
import type { Member } from "./context";

const WORD: Record<MemberStatus, Key> = {
  paused: "team.paused",
  needs: "thread.st.needs",
  working: "thread.st.running",
  stuck: "team.stuck",
  offline: "bot.offline",
  // a member still starting up, as the Team page words it (item 483)
  checking: "team.s.checking",
  idle: "thread.st.idle",
  // the list is not given how the jobs' read stands, so it never says this; the table is whole all the same
  unread: "team.s.unread",
};

/** The word for a member's state. */
export const stateWord = (state: MemberStatus): string => t(WORD[state]);

/** A member that Pause everyone holds does nothing until Resume everyone: the list greys them, and picking them offers Resume first
 *  (the flow's "No permission"). Mentioning them is still allowed, since the person may mean to ask once the team is back. */
export const isPaused = (m: Pick<Member, "state">): boolean => m.state === "paused";
