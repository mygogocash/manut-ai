// Kit on this Mac, for Home's box on Connected (item 251f; docs/code-editor.md, "The owner's view of Kit's work", open question 3,
// which the owner answered yes on 3 Dec 2026). Connected's team has no Kit, so nobody there makes pages and tools. Where this Mac has
// a project and a signed-in agent that the person chose on Code's first visit, the box's menu lists Kit all the same (item 382b), and
// what is asked starts a lane here, on their own coding plan and never the shop's AI budget. This file says when a Mac has them
// (`macKit`, pure) and reads what that rule needs from the stores (`useMacKit`). It is kept apart from home.ts because it reaches the
// Code page (the agents its box offers), and the Code page reaches home.ts back through the chat box, so home.ts holds only the rules
// that need none of it.
import { useEffect } from "react";
import { nextAgents } from "../code/NextStep";
import { useCodePreferences } from "../code/codeVisitState";
import { agentLabel, type AgentId, type AgentInfo, type Recent } from "../sessions/agents";
import { pathKey, useGoneFolders } from "../sessions/folders";
import { getSessions, useSessions } from "../sessions/sessions";
import { sessionAccountSuffix } from "../sessions/SessionsSection";
import { signInRead, type SignInKnowledge } from "../sessions/signedOut";
import { useAccounts } from "../settings/accounts/useAccounts";
import type { MacKit } from "./home";

/** Everything `macKit` reads, as the stores hold it. */
export interface MacKitSources {
  /** The team lists members. While it lists none it is still being read, and a Kit that is there could still show up, which
   *  Practice's does a moment after the app starts: a lane must never be offered where the team's Kit is about to be. */
  teamListed: boolean;
  /** The project and the agent chosen on Code's first visit (or in Settings › Under the hood › Code), which is where the person
   *  said which project Kit works in and with which agent; nothing else on this Mac says it. */
  project: string | null;
  agent: AgentId | null;
  /** The agents this Mac has (null until the shell has listed them) and the sessions it started lately, which order them. */
  agents: AgentInfo[] | null;
  recent: Recent[];
  /** The folders the app has found gone in this run (`folders.ts`). */
  gone: readonly string[];
  /** What the app has read of this Mac's accounts. */
  accounts: SignInKnowledge;
}

/**
 * The Kit this Mac has for Home's box, or null. It has one while the team is listed, the project is chosen and has not been found
 * gone, and the agent chosen is one the Code page's own box offers (installed, turned on, and one that asks before a tool runs) and
 * is signed in. Signed in means read as signed in, or an agent whose sign-in the app cannot read at all (it counts as signed in, as
 * the first visit's agent step and the + menu count it, which offer such an agent with no word against it); never "read as signed
 * out", and never "not read yet", so Kit is not listed for a moment and then gone. The first visit keeps an agent that is signed out
 * as a preference all the same, which is why the sign-in is read again here, when the choice is used.
 *
 * The app looks nothing up on disk for its folder list (`folders.ts`), so "this Mac has the project" is that the choice is kept
 * and the app has not found its folder gone; a folder that is missing for any other reason shows when the lane starts.
 */
export function macKit(s: MacKitSources): MacKit | null {
  if (!s.teamListed || !s.project || !s.agent) return null;
  if (s.gone.includes(pathKey(s.project))) return null;
  if (!nextAgents(s.agents, s.recent).some((a) => a.id === s.agent)) return null;
  const signIn = signInRead(s.accounts, s.agent);
  if (signIn === "out" || signIn === "unread") return null;
  return { agent: s.agent, agentWord: agentLabel(s.agent, s.agents), folder: s.project, account: sessionAccountSuffix(s.accounts.groups, s.agent) };
}

/** `macKit`, read from the stores Home already follows. The shell is asked which agents this Mac has only when a project and an
 *  agent are chosen, as the Code page's box asks when it is drawn, so a Mac that never chose them costs Home nothing. */
export function useMacKit(teamListed: boolean): MacKit | null {
  const prefs = useCodePreferences();
  const ss = useSessions();
  const accounts = useAccounts();
  const gone = useGoneFolders();
  const wanted = teamListed && !!prefs.project && !!prefs.agent;
  useEffect(() => {
    if (wanted && ss.agents === null) void getSessions().loadAgents();
  }, [wanted, ss.agents]);
  return macKit({ teamListed, project: prefs.project, agent: prefs.agent, agents: ss.agents, recent: ss.recent, gone, accounts });
}
