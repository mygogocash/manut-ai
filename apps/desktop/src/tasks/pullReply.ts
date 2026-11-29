// Item 158 shares item 75's approval-core store. A host never receives editable text at settlement.
import type { ApprovalRecord } from "@manut/approval-core";
import { openReviewAsk, answerPullActionAsk, withdrawPullActionAsk } from "../code/reviewAsk";
import { maskSecrets } from "../lib/secrets";
import type { Key } from "../i18n";
import type { TaskHost } from "./host";

export type PullAction =
  | { kind: "reply"; thread: string; comment: string; body: string }
  | { kind: "resolve" | "unresolve"; thread: string; comment: string }
  | { kind: "lines"; path: string; start: number; line: number; side: "LEFT" | "RIGHT"; body: string }
  | { kind: "close" | "reopen" };
export interface PullActionRequest { repo: string; number: number; action: PullAction }
export interface PullActionAsk { id: string; request: PullActionRequest; head: string }
export interface PullActionDone { outcome: "done" | "declined" | "refused"; error: string }
export type PullActionHost = Pick<TaskHost, "pullActionAsk" | "pullActionSettle" | "pullActionWithdraw">;
export const ACTION_WORDS: Record<PullAction["kind"], Key> = { reply: "prs.action.reply", resolve: "prs.action.resolve", unresolve: "prs.action.unresolve", lines: "prs.action.lines", close: "prs.action.close", reopen: "prs.action.reopen" };
export const hasWords = (a: PullAction): a is Extract<PullAction, { body: string }> => "body" in a;
export function refusalWord(code: string): Key {
  if (/permission|forbidden|not_permitted|HTTP 40[13]/i.test(code)) return "prs.action.noPermission";
  if (code === "closed") return "prs.action.closed";
  if (code === "merged") return "prs.action.merged";
  if (code === "thread_gone") return "prs.action.threadGone";
  if (code === "changed" || code === "already_open") return "prs.action.changed";
  if (code === "bad_words") return "prs.action.badWords";
  return "prs.action.failed";
}
export type ActionState = { stage: "draft" | "opening" | "confirm" | "sending" | "done"; ask?: PullActionAsk; error?: string; done?: PullActionDone };
export class PullActionFlow {
  private state: ActionState = { stage: "draft" };
  private listeners = new Set<() => void>();
  private closed = false;
  constructor(private host: PullActionHost) {}
  get = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(state: ActionState) { this.state = state; for (const fn of this.listeners) fn(); }
  async open(request: PullActionRequest) {
    if (this.state.stage !== "draft" || this.closed) return;
    this.set({ stage: "opening" });
    try {
      if (!this.host.pullActionAsk) throw new Error("no_shell");
      const ask = await this.host.pullActionAsk(structuredClone(request));
      if (this.closed) { await this.host.pullActionWithdraw?.(ask.id); return; }
      await openReviewAsk(ask);
      if (this.closed) { await withdrawPullActionAsk(this.host, ask.id); return; }
      this.set({ stage: "confirm", ask });
    } catch (e) { this.set({ stage: "draft", error: maskSecrets(e instanceof Error ? e.message : String(e)) }); }
  }
  async answer(yes: boolean) {
    const ask = this.state.ask;
    if (!ask || this.state.stage !== "confirm" || this.closed) return;
    this.set({ stage: "sending", ask });
    const result = await answerPullActionAsk(this.host, ask.id, yes);
    this.set(result.ok ? { stage: "done", ask, done: result.done } : { stage: "done", ask, error: result.refused });
  }
  async close() {
    this.closed = true;
    if (this.state.stage === "confirm" && this.state.ask) await withdrawPullActionAsk(this.host, this.state.ask.id);
  }
}

/** A stand-in's boundary check is shared with its tests; the real shell additionally checks its immutable ask. */
export function exactPullApproval(record: ApprovalRecord, ask: PullActionAsk): boolean {
  return record.status === "decided" && record.request.kind === "public_post" && record.request.revision === 1 && record.decision.seenRevision === 1 && record.decision.requestId === ask.id && record.decision.role === "owner" && record.decision.decidedBy === "this-mac" && ["yes", "no"].includes(record.decision.optionId) && JSON.stringify(record.request.detail) === JSON.stringify(ask);
}
