// @vitest-environment jsdom
// Recording the person's own answers through chat/cards/respond.ts for Needs you's "You answered N today" (item 362):
// approvals, Change + Save and send, and questions are counted once per ask when a person answered (`from` set), never for
// Kit's dial (`from` omitted), never on refusal/unknown/elsewhere, always for the workspace where the answer began, and
// dropped if a deliberate sign-out (`clearHalfDone`) ran while the answer was in flight.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answeredToday, reloadAnswers } from "../../app/answers";
import { clearHalfDone } from "../../app/signOutClear";
import { setLang } from "../../i18n";
import type { AnswerRun, ReviseRun } from "../../state/createStore";
import type { ApprovalItem, ClarifyItem } from "../../state/store";
import { changeAndSettle, settleApprovalOutcome, settleQuestionOutcome } from "./respond";

const BANGKOK = "Asia/Bangkok";
const NOW = Date.UTC(2026, 11, 11, 6, 0, 0);

function standIn(shop = "shop-a") {
  const approval: ApprovalItem = {
    kind: "approval",
    id: "approval-r1",
    ts: 1,
    request_id: "r1",
    title: "Send a reply",
    command: "reply",
    words: "Old words",
    revision: 1,
    choices: ["once", "deny"],
  };
  const question: ClarifyItem = {
    kind: "clarify",
    id: "clarify-r1",
    ts: 2,
    request_id: "r1",
    question: "Which environment?",
    choices: ["Staging", "Production"],
  };
  const state = {
    chats: { buddy: { items: [approval, question] as (ApprovalItem | ClarifyItem)[] } },
    lastError: null as string | null,
    shops: { current: shop as string | null },
  };
  const pendingApprove: ((run: AnswerRun) => void)[] = [];
  const pendingRevise: ((run: ReviseRun) => void)[] = [];
  const pendingClarify: ((ok: boolean) => void)[] = [];

  const updateApproval = (patch: Partial<ApprovalItem>) => {
    state.chats.buddy.items = state.chats.buddy.items.map((i) => (i.kind === "approval" && i.id === approval.id ? { ...i, ...patch } : i));
  };
  const updateQuestion = (patch: Partial<ClarifyItem>) => {
    state.chats.buddy.items = state.chats.buddy.items.map((i) => (i.kind === "clarify" && i.id === question.id ? { ...i, ...patch } : i));
  };

  const actions = {
    respondApproval: (_req: string, choice: ApprovalItem["resolved"]) =>
      new Promise<AnswerRun>((resolve) => {
        pendingApprove.push((run) => {
          if (run.ok) updateApproval({ resolved: choice });
          resolve(run);
        });
      }),
    reviseApproval: (_req: string, words: string, _revision: number) =>
      new Promise<ReviseRun>((resolve) => {
        pendingRevise.push((run) => {
          if (run.ok) updateApproval({ words, revision: run.revision });
          resolve(run);
        });
      }),
    respondClarify: (_req: string, answer: string) =>
      new Promise<void>((resolve) => {
        pendingClarify.push((ok) => {
          if (ok) updateQuestion({ answer });
          else state.lastError = "refused";
          resolve();
        });
      }),
  };

  return {
    store: { getState: () => state, actions } as never,
    state,
    approval,
    question,
    finishApprove: (run: AnswerRun = { ok: true }) => pendingApprove.shift()!(run),
    finishRevise: (run: ReviseRun = { ok: true, revision: 2 }) => pendingRevise.shift()!(run),
    finishClarify: (ok = true) => pendingClarify.shift()!(ok),
  };
}

beforeEach(() => {
  setLang("en");
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  reloadAnswers();
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  reloadAnswers();
});

describe("counting the person's answers through respond.ts", () => {
  it("counts an accepted approval from a person's surface, and ignores Kit's dial (no `from`)", async () => {
    const dial = standIn("shop-a");
    const dialRun = settleApprovalOutcome(dial.store, "buddy", dial.approval, "once");
    dial.finishApprove({ ok: true });
    expect(await dialRun).toEqual({ kind: "accepted", choice: "once" });
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);

    const card = standIn("shop-a");
    const cardRun = settleApprovalOutcome(card.store, "buddy", card.approval, "once", undefined, { from: "card" });
    card.finishApprove({ ok: true });
    expect(await cardRun).toEqual({ kind: "accepted", choice: "once" });
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
  });

  it("does not count refused, unknown, or elsewhere outcomes", async () => {
    for (const run of [
      { ok: false, code: "not_taken" } as AnswerRun,
      { ok: false, code: "unknown" } as AnswerRun,
      { ok: false, code: "already_decided" } as AnswerRun,
    ]) {
      const t = standIn("shop-a");
      const p = settleApprovalOutcome(t.store, "buddy", t.approval, "once", undefined, { from: "card" });
      t.finishApprove(run);
      await p;
    }
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
  });

  it("counts Change + Save and send once when accepted, and keeps question counts separate from approvals sharing a request_id", async () => {
    const t = standIn("shop-a");
    const change = changeAndSettle(t.store, "buddy", { ...t.approval, revision: 1 }, "New words", { from: "card" });
    t.finishRevise({ ok: true, revision: 2 });
    await Promise.resolve();
    t.finishApprove({ ok: true });
    expect(await change).toEqual({ kind: "accepted", choice: "once" });
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);

    const q = settleQuestionOutcome(t.store, "buddy", t.question, "Staging", { from: "card" });
    t.finishClarify(true);
    expect(await q).toEqual({ kind: "accepted" });
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(2);
  });

  it("credits the approval's own shop even with another selected", async () => {
    const t = standIn("shop-a");
    t.approval.shop = { id: "shop-b", name: "B", owner: "Bee", role: "owner" };
    const p = settleApprovalOutcome(t.store, "buddy", t.approval, "once", undefined, { from: "card" });
    t.finishApprove({ ok: true });
    expect(await p).toEqual({ kind: "accepted", choice: "once" });
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
    expect(answeredToday("shop-b", NOW, BANGKOK)).toBe(1);
  });

  it("counts an answer for the workspace where it began when the user switches workspaces before it finishes", async () => {
    const t = standIn("shop-a");
    const p = settleApprovalOutcome(t.store, "buddy", t.approval, "once", undefined, { from: "card" });
    t.state.shops.current = "shop-b";
    t.finishApprove({ ok: true });
    expect(await p).toEqual({ kind: "accepted", choice: "once" });
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(1);
    expect(answeredToday("shop-b", NOW, BANGKOK)).toBe(0);
  });

  it("drops an in-flight answer when deliberate sign-out (`clearHalfDone`) runs before it finishes", async () => {
    const t = standIn("shop-a");
    const p = settleApprovalOutcome(t.store, "buddy", t.approval, "once", undefined, { from: "card" });
    clearHalfDone({ dispatch: () => undefined });
    t.finishApprove({ ok: true });
    expect(await p).toEqual({ kind: "accepted", choice: "once" });
    expect(answeredToday("shop-a", NOW, BANGKOK)).toBe(0);
  });
});
