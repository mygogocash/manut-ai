import { beforeEach, expect, it, vi } from "vitest";
import type { ApprovalRecord } from "@manut/approval-core";
import { renderToStaticMarkup } from "react-dom/server";
import { inferStack, stackReadFailed, stackVerdict, stackWords, fillRestack, checkedStackRequest, type StackSnapshot, type StackAsk, type StackDone, type StackHost } from "./pullStack";
import { StackChip } from "./StackChip";
import { PullStack, StackAskWords } from "./PullStackPanel";
import { answerStackAsk, openReviewAsk, resetReviewAsks, reviewAskRecord, withdrawStackAsk } from "../code/reviewAsk";
import { MockTaskHost, TauriTaskHost, type MockTaskCall } from "./host";
import { getDraft, setDraft } from "../app/drafts";
import type { StackPullRequestNode } from "./stack/pull-request-stack";
const node = (n: number, over: Partial<StackPullRequestNode> = {}): StackPullRequestNode => ({ number: n, title: `Request ${n}`, url: "", state: "OPEN", isDraft: false, isCrossRepository: false, headRefName: `b${n}`, headRefOid: `${n}`.repeat(40), baseRefName: n === 1 ? "main" : `b${n-1}`, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", reviewDecision: "APPROVED", updatedAt: "2026-11-29", isMergeQueueEnabled: false, mergeQueueEntry: null, ...over });
const snapshot = (nodes = [node(1), node(2), node(3)]): StackSnapshot => ({ nodes, defaultBranch: "main", methods: ["merge", "squash"] });
const request = { repo: "o/r", numbers: [1,2,3], method: "squash" };
beforeEach(resetReviewAsks);
it("uses Paradev's whole bottom-first chain above and below the selected request; forks cannot join", async () => {
  const s = snapshot([node(9, { isCrossRepository: true, baseRefName: "b1" }), node(3), node(1), node(2)]);
  const stack = (await inferStack(s, 2))!;
  expect(stack.layers.map((n) => n.number)).toEqual([1,2,3]);
  expect(stack.currentPosition).toBe(2);
  expect(await inferStack(snapshot([node(1)]), 1)).toBeNull();
  expect(await inferStack(s, 9)).toBeNull();
});
it("one verdict covers every layer and missing status never reads all green", async () => {
  const s = (await inferStack(snapshot(), 2))!;
  expect(stackVerdict(s)).toBe("green");
  expect(renderToStaticMarkup(<StackChip stack={s} />)).toContain("Stack 3 · All green");
  s.layers[0].mergeStateStatus = "UNSTABLE"; expect(stackVerdict(s)).toBe("failing");
  s.layers[0].mergeStateStatus = "BEHIND"; expect(stackVerdict(s)).toBe("behind");
  // a conflict is the base moving on, not a failing check: it reads as behind its base, and a failing check still wins over it
  s.layers[0].mergeStateStatus = "DIRTY"; expect(stackVerdict(s)).toBe("behind");
  s.layers[0].mergeStateStatus = "CLEAN"; s.layers[1].mergeable = "conflicting"; expect(stackVerdict(s)).toBe("behind");
  s.layers[2].mergeStateStatus = "UNSTABLE"; expect(stackVerdict(s)).toBe("failing");
  s.layers[2].mergeStateStatus = "CLEAN"; s.layers[1].mergeable = "mergeable";
  s.layers[0].mergeStateStatus = "CLEAN"; s.layers[2].reviewDecision = "review_required"; expect(stackVerdict(s)).toBe("waiting");
  s.layers[2].reviewDecision = "approved"; s.layers[1].mergeStateStatus = null; expect(stackVerdict(s)).toBe("waiting");
});
it("Restack only appends a masked unsent draft naming every request and base; a full draft stays intact", async () => {
  const s = (await inferStack(snapshot(), 2))!;
  setDraft("stack-box", "My existing words");
  expect(fillRestack("stack-box", "o/r", s)).toBe(true);
  const draft = getDraft("stack-box");
  expect(draft).toContain("My existing words\n\nRestack");
  for (let n=1;n<=3;n++) expect(draft).toContain(`Request #${n}: head "b${n}", base "${n===1?"main":`b${n-1}`}"`);
  expect(draft).toContain("Ask me before any rebase or push.");
  setDraft("stack-full", "x".repeat(20_000));
  expect(fillRestack("stack-full", "o/r", s)).toBe(false);
  expect(getDraft("stack-full")).toBe("x".repeat(20_000));
});
it("shows every approved target, method, head and queue instruction whole, with escaped branch words", () => {
  const ask: StackAsk = { id: "a", repo: "o/r", layers: [{ number: 1, node: "PR_1", branch: "<untrusted>", base: "main", head: "a".repeat(40), method: "squash", queue: true }, { number: 2, node: "PR_2", branch: "b2", base: "b1", head: "b".repeat(40), method: "merge", queue: false }] };
  const html = renderToStaticMarkup(<StackAskWords ask={ask} />);
  expect(html).toContain("Request #1: &lt;untrusted&gt; into main · squash");
  // a request above the first lands on the first one's base once the one below has merged, and the ask says so before the press
  expect(html).toContain("Request #2: b2 into main once #1 has merged and GitHub has moved it off b1 · merge");
  expect(html).toContain("a".repeat(40)); expect(html).toContain("b".repeat(40));
  expect(html).toContain("merge queue"); expect(html).toContain("Earlier merges stay merged");
  expect(html).toContain("only once GitHub has moved it onto main"); expect(html).toContain("never changes a base");
});
it("a request with no stack to report draws nothing, so it adds no empty section to the detail", () => {
  // the first draw, before the read has answered, is what every request outside a stack keeps drawing
  expect(renderToStaticMarkup(<PullStack host={make().host} repo="o/r" number={9} lane={null} />)).toBe("");
});
it("a repository too large to read as a stack says nothing on each request, and any other failed read offers a retry", () => {
  expect(stackReadFailed(null)).toBe(false);
  expect(stackReadFailed("Error: stack_incomplete")).toBe(false);
  expect(stackReadFailed("Error: stack_too_large")).toBe(false);
  expect(stackReadFailed("Error: gh: Could not resolve host")).toBe(true);
  expect(stackReadFailed("Error: stack_unread")).toBe(true);
});
it("says a refusal in words, and shows GitHub's own line masked", () => {
  expect(stackWords("Error: not_moved")).toContain("has not moved this request");
  expect(stackWords("changed")).toContain("changed after you approved");
  expect(stackWords("GraphQL: Pull Request is not mergeable")).toBe("GraphQL: Pull Request is not mergeable");
  expect(stackWords("token ghp_abcdefghijklmnopqrstuvwxyz0123456789")).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
});
const make = () => {
  const g = { __manutTasks: { stacks: { "o/r": snapshot() } }, __manutTaskCalls: [] as MockTaskCall[] };
  return { g, host: new MockTaskHost(g) };
};
it("opens one exact approval-core public ask; concurrent presses and shell replay merge once", async () => {
  const { g, host } = make(); const a = await host.pullStackAsk(request); await openReviewAsk(a);
  expect((await reviewAskRecord(a.id))?.status).toBe("pending");
  expect(g.__manutTaskCalls.some((c) => c.op === "pullStackWrite")).toBe(false);
  const results = await Promise.all([answerStackAsk(host,a.id,true),answerStackAsk(host,a.id,true)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(g.__manutTaskCalls.filter((c) => c.op === "pullStackWrite")).toHaveLength(1);
  await expect(host.pullStackSettle((await reviewAskRecord(a.id))!)).rejects.toThrow("already_decided");
});
it("the page sends one settled record per ask, even to a shell that would not refuse a replay", async () => {
  // approval-core's store is the page's own settle-once: the host here refuses nothing, so only the store stands in the way
  const settle = vi.fn(async (): Promise<StackDone> => ({ outcome: "done", completed: [1, 2, 3], stopped: null, error: "" }));
  const host: StackHost = { pullStackSettle: settle, pullStackWithdraw: vi.fn(async () => undefined) };
  const mock = make().host; const a = await mock.pullStackAsk(request); await openReviewAsk(a);
  const results = await Promise.all([answerStackAsk(host, a.id, true), answerStackAsk(host, a.id, true), answerStackAsk(host, a.id, false)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(settle).toHaveBeenCalledTimes(1);
  expect(await answerStackAsk(host, a.id, true)).toMatchObject({ ok: false });
  expect(settle).toHaveBeenCalledTimes(1);
  // a withdrawn ask is answered by no one and reaches the shell not at all
  const b = await mock.pullStackAsk(request); await openReviewAsk(b); await withdrawStackAsk(host, b.id);
  expect(await answerStackAsk(host, b.id, true)).toMatchObject({ ok: false });
  expect(settle).toHaveBeenCalledTimes(1);
});
it("decline, withdrawal, changed words and a changed upper head authorize zero writes", async () => {
  for (const kind of ["no", "withdraw", "changed", "head"]) {
    resetReviewAsks(); const { g, host } = make(); const a = await host.pullStackAsk(request); await openReviewAsk(a);
    if (kind === "withdraw") { await withdrawStackAsk(host, a.id); expect(await answerStackAsk(host,a.id,true)).toMatchObject({ok:false}); }
    else if (kind === "changed") {
      // a record the person has decided, taken before it reaches any shell, then changed one thing at a time: each is no approval
      let decided: ApprovalRecord | null = null;
      await answerStackAsk({ pullStackSettle: async (r) => { decided = r; return { outcome: "done", completed: [], stopped: null, error: "" }; }, pullStackWithdraw: async () => undefined }, a.id, true);
      const changes: Array<(p: any) => void> = [
        (p) => { p.request.detail.layers[0].base = "elsewhere"; },
        (p) => { p.request.detail.repo = "other/repo"; },
        (p) => { p.request.detail.layers.pop(); },
        (p) => { p.decision.decidedBy = "an-agent"; },
        (p) => { p.decision.role = "member"; },
        (p) => { p.decision.seenRevision = 2; },
        (p) => { p.request.kind = "spend"; },
      ];
      for (const change of changes) { const p = structuredClone(decided!); change(p); await expect(host.pullStackSettle(p)).rejects.toThrow("approval_mismatch"); }
      expect(g.__manutTaskCalls.filter((c) => c.op === "pullStackWrite")).toHaveLength(0);
      // none of those spent the ask: the record as decided still settles, once
      await expect(host.pullStackSettle(decided!)).resolves.toMatchObject({ outcome: "done" });
      expect(g.__manutTaskCalls.filter((c) => c.op === "pullStackWrite")).toHaveLength(1); continue;
    }
    else { if (kind === "head") g.__manutTasks.stacks["o/r"].nodes[2].headRefOid="f".repeat(40); const r=await answerStackAsk(host,a.id,kind!=="no"); expect(r).toMatchObject({ok:true,done:{outcome:kind==="no"?"declined":"refused"}}); }
    expect(g.__manutTaskCalls.filter((c) => c.op === "pullStackWrite")).toHaveLength(0);
  }
});
it("rejects noninteger, oversized, repeated request numbers and uncontrolled methods", () => {
  for (const numbers of [[0,2],[1,1_000_000_000],[1,1],[1,1.5],[1],Array.from({length:26},(_,i)=>i+1)]) expect(checkedStackRequest({...request,numbers})).toBe(false);
  expect(checkedStackRequest({...request,method:"--admin"})).toBe(false);
});
it("Tauri sends only typed ask input, the settled record and an ID, with no generic write endpoint", async () => {
  const invoke = vi.fn(async () => null);
  vi.doMock("@tauri-apps/api/core", () => ({invoke}));
  const host=new TauriTaskHost(); await host.pullStackRead("o/r"); await host.pullStackAsk(request); await host.pullStackWithdraw("a");
  expect(invoke.mock.calls).toEqual([["pull_stack_read",{repo:"o/r"}],["pull_stack_ask",{request}],["pull_stack_withdraw",{id:"a"}]]);
  vi.doUnmock("@tauri-apps/api/core");
});
