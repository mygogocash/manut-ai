// An agent the app can tell is installed but not signed in, said in the + menu before the first message (item 68).
// The app knows a sign-in in two ways, both already read for Settings › Accounts and neither one a run of the agent:
//   - Claude Code and Codex: the CLI's own status command (`claude auth status --json`, `codex login status`; src-tauri
//     accounts.rs `fixed_args`), asked for each account every minute by the Accounts watcher.
//   - Grok: whether the account's own folder holds Grok's `auth.json` (a stat, never opened; accounts.rs `signed_in_here`),
//     the same reading the Accounts page words as "Not signed in".
// Cursor and Antigravity (item 260): the read Settings › Providers makes of their own status command (providerSignins.ts).
// Every other agent (oh-my-pi, OpenCode, DeepSeek Harness, the other ACP agents, a person's own) has no command the app can
// ask, so since item 260b it is told only by what its last chat in this run said (`reportSignin` in providerSignins.ts), and
// shows nothing before one; pi and OmO are offered nowhere since item 170, and pi has no accounts since then. The knowledge can be stale
// (someone signs in from a terminal a moment ago), so the row stays pickable: this only says what the app last read.
import type { AccountGroup } from "../lib/protocol";
import type { LoginStatus } from "../settings/accounts/native";
import { accountForNewSessions, mergeRow } from "../settings/accounts/rules";
import { t } from "../i18n";
import type { AgentId } from "./agents";
import { SESSION_CLI } from "./sessionCli";
import { providerSignedOut } from "./providerSignins";
import type { SignIn } from "../settings/providers/model";

/** What the app has read about accounts: `groups` and `status` as `useAccounts()` keeps them. */
export interface SignInKnowledge {
  groups: AccountGroup[] | null;
  /** `${cli}:${account}` -> the CLI's own status. */
  status: Record<string, LoginStatus>;
}

/** The CLI's own sign-in command, from the fixed list accounts.rs runs for Settings › Accounts. Grok's is not known to the
 *  app, so its tooltip names no command. */
const LOGIN_COMMAND: Partial<Record<AgentId, string>> = { claude: "claude auth login", codex: "codex login", grok: "grok login" };

/** What the app has read of whether the account a new session of `agent` runs as is signed in: "in" or "out" where it can tell;
 *  "unread" while this computer's accounts have not been read at all, for an agent whose sign-in the app could read once they
 *  are; "unknown" where it never can (an agent with no account check, or an account the list does not hold). A reader that
 *  needs a sign-in waits on "unread" and decides on "unknown" as it must, where `agentSignedOut` is only false for both
 *  (item 251f: Home's box on Connected lists Kit on this Mac only after the read, so it never offers one the read then takes away). */
export type SignInRead = "in" | "out" | "unread" | "unknown";

export function signInRead(known: SignInKnowledge, agent: AgentId, own: Readonly<Record<string, SignIn>> = {}): SignInRead {
  const cli = SESSION_CLI[agent];
  // Cursor and Antigravity have no account here: their own status command's read (item 260) is the only one there is, and it
  // says only when they are signed out
  if (!cli) return providerSignedOut(own, agent) ? "out" : "unknown";
  if (known.groups === null) return "unread";
  const account = accountForNewSessions(known.groups, cli);
  if (!account) return "unknown";
  return mergeRow(account, known.status[`${cli}:${account.id}`]).signedIn ? "in" : "out";
}

/** True only when the app has read that the account a new session of `agent` runs as is not signed in. False for "signed
 *  in" and for "cannot tell" alike, so nothing new shows where the app does not know. */
export const agentSignedOut = (known: SignInKnowledge, agent: AgentId, own: Readonly<Record<string, SignIn>> = {}): boolean =>
  signInRead(known, agent, own) === "out";

/** The quiet word on the row. */
export const signedOutWord = (): string => t("ss.notSignedIn");

/** The row's tooltip: that the agent is not signed in, how (in its own CLI, in a terminal), and that it can still start. */
export function signedOutTip(agent: AgentId, label: string): string {
  const command = LOGIN_COMMAND[agent];
  return command ? t("ss.signedOutTip", { agent: label, command }) : t("ss.signedOutTipPlain", { agent: label });
}
