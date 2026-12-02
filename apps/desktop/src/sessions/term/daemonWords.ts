// The words the terminal helper's cards and rows are made of (item 153f). Plain functions of a count or a time, so a test can
// read them without drawing anything; every word is in the dictionaries (`daemon.*`).
import { t } from "../../i18n";
import type { DaemonQuitAsk } from "./daemon";

/** "2 terminals and 1 agent", "1 terminal", "3 agents": what is still running, for the quit card. */
export function countsWords(ask: DaemonQuitAsk): string {
  const terminals = ask.terminals === 0 ? "" : ask.terminals === 1 ? t("daemon.n.terminalOne") : t("daemon.n.terminalMany", { n: ask.terminals });
  const agents = ask.agents === 0 ? "" : ask.agents === 1 ? t("daemon.n.agentOne") : t("daemon.n.agentMany", { n: ask.agents });
  return terminals && agents ? t("daemon.n.both", { terminals, agents }) : terminals || agents;
}

/** "2 h 10 min", "45 min", "3 h": a whole number of minutes as a person says it. */
export function minutesWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 && m > 0 ? t("daemon.kept.hm", { h, m }) : h > 0 ? t("daemon.kept.h", { h }) : t("daemon.kept.m", { m });
}

/** The quiet line on a row whose program the helper kept while the app was closed, or "" when it is not one. `ended` is how the
 *  row stands (a program that ended meanwhile says so, with its exit code when it had one). */
export function keptLine(o: { minutes: number | null; status: string; exitCode?: number | null }): string {
  if (o.minutes === null) return "";
  if (o.status === "exited" || o.status === "failed") return o.exitCode === null || o.exitCode === undefined ? t("daemon.kept.ended") : t("daemon.kept.endedExit", { code: o.exitCode });
  return t("daemon.kept.line", { time: minutesWords(o.minutes) });
}

/** "1 program", "3 programs": what the helper keeps, for Settings and the Stop everything card. */
export const programsWords = (n: number): string => (n === 1 ? t("daemon.state.keepsOne") : n === 0 ? t("daemon.state.keepsNone") : t("daemon.state.keepsMany", { n }));
