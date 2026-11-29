import type { AgentId } from "../sessions/agents";
import type { SessionsStore } from "../sessions/sessions";
import { t } from "../i18n";
import { issueMessage, issueTemplate, threadTitle, type IssueMessageDetail } from "./message";
import type { TaskItem } from "./types";

/** Selection belongs to the mounted Tasks page, never to its saved filters or to a hosting service. */
export function toggleIssue(selected: readonly number[], number: number): number[] {
  return selected.includes(number) ? selected.filter((n) => n !== number) : [...selected, number];
}

/** Select all means the visible page, including a search, rather than unseen issues on the server. */
export function selectAllIssues(selected: readonly number[], rows: readonly Pick<TaskItem, "number">[]): number[] {
  const visible = rows.map((r) => r.number);
  return visible.every((n) => selected.includes(n)) ? selected.filter((n) => !visible.includes(n)) : [...new Set([...selected, ...visible])];
}

type TaskSessions = Pick<SessionsStore, "draftChat" | "queueTaskLane">;

/** Both Start in thread and Start N lanes use the + menu's chat draft and its ordinary start, through 102h's scheduler. */
export function startTaskLane(sessions: TaskSessions, agent: AgentId, cwd: string, detail: IssueMessageDetail, template = issueTemplate(agent)): string {
  const text = issueMessage(detail, template);
  if (!text.trim()) throw new Error(t("tasks.lanes.emptyPrompt"));
  const id = sessions.draftChat(agent, cwd, true);
  sessions.queueTaskLane(id, text, threadTitle(detail.item));
  return id;
}

/** Read and validate the whole selection before opening any draft. Closing or changing Tasks cancels the pending read. */
export async function startTaskLanes(sessions: TaskSessions, agent: AgentId, cwd: string, selected: readonly number[], read: (number: number) => Promise<IssueMessageDetail>, current: () => boolean = () => true): Promise<string[]> {
  const template = issueTemplate(agent);
  const details: IssueMessageDetail[] = [];
  for (const number of selected) {
    if (!current()) return [];
    details.push(await read(number));
  }
  if (!current()) return [];
  if (details.some((d) => !issueMessage(d, template).trim())) throw new Error(t("tasks.lanes.emptyPrompt"));
  return details.map((d) => startTaskLane(sessions, agent, cwd, d, template));
}
