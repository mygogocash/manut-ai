// The one-press sign-in on a Claude Code or Codex session that ended because it is not signed in (item 260b). The press
// asks the shell to start the agent's own sign-in (`agent_signin_start`: `claude auth login` or `codex login`, fixed
// arguments, its output never read), which opens the browser as it does in a terminal. The answer is only whether the
// agent is signed in now: nothing the CLI prints, no token and no link reaches the page. Restart then carries on.
import { useState } from "react";
import { t } from "../i18n";
import type { SessionHost } from "./host";
import { reloadAccounts } from "../settings/accounts/useAccounts";

/** The agents whose sign-in the shell starts with one press: the same two `agent_signin.rs` accepts. */
export const ONE_PRESS: ReadonlySet<string> = new Set(["claude", "codex"]);

export type SignInPhase = "idle" | "waiting" | "done" | "not" | "failed";

/** Ask the shell once and say where that leaves the press. Only the shell's yes or no is looked at; a refusal or a
 *  failure to start is "failed", which still leaves the terminal and Restart beside it. */
export async function pressSignIn(host: Pick<SessionHost, "agentSignIn">, agent: string, account?: string): Promise<SignInPhase> {
  if (!ONE_PRESS.has(agent) || !host.agentSignIn) return "failed";
  try {
    return (await host.agentSignIn(agent, account)) === true ? "done" : "not";
  } catch {
    return "failed";
  }
}

/** The line beside the button for each phase ("" while nothing was pressed). */
export function signInSaid(phase: SignInPhase, label: string): string {
  switch (phase) {
    case "waiting":
      return t("ss.signin.browser", { agent: label });
    case "done":
      return t("ss.signin.done", { agent: label });
    case "not":
      return t("ss.signin.not", { agent: label });
    case "failed":
      return t("ss.signin.failed", { agent: label });
    default:
      return "";
  }
}

export function OnePressSignIn({ host, agent, account, label }: { host: Pick<SessionHost, "agentSignIn">; agent: string; account?: string; label: string }) {
  const [phase, setPhase] = useState<SignInPhase>("idle");
  if (!ONE_PRESS.has(agent) || !host.agentSignIn) return null;
  const press = async () => {
    setPhase("waiting");
    setPhase(await pressSignIn(host, agent, account));
    // the + menu's mark and Settings › Accounts read the new sign-in now, not at the next minute
    void reloadAccounts().catch(() => undefined);
  };
  const said = signInSaid(phase, label);
  return (
    <>
      {phase !== "done" && (
        <button type="button" className="ss-restart" disabled={phase === "waiting"} onClick={() => void press()} data-testid="session-signin-press">
          {phase === "waiting" ? t("ss.signin.waiting") : t("ss.signin.press")}
        </button>
      )}
      {said && (
        <span className="ss-ended-t" role="status" data-testid="session-signin-said">
          {said}
        </span>
      )}
    </>
  );
}
