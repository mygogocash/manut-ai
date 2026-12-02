import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { resetReviewAsks, reviewAskRecord, answerPullActionAsk } from "../code/reviewAsk";
import { MockTaskHost, TauriTaskHost, type MockTaskCall } from "./host";
import { PullActionFlow, refusalWord, type PullAction, type PullActionAsk } from "./pullReply";
import { PullActionWords, PullReplyEditor } from "./PullReplyEditor";

const actions: PullAction[] = [
  { kind: "reply", thread: "PRRT_thread", comment: "PRRC_comment", body: "First line\nSecond line with $(words); 'quotes'" },
  { kind: "resolve", thread: "PRRT_thread", comment: "PRRC_comment" },
  { kind: "unresolve", thread: "PRRT_thread", comment: "PRRC_comment" },
  { kind: "lines", path: "src/cart.ts", start: 12, line: 18, side: "RIGHT", body: "All of these words\nStay whole." },
  { kind: "close" }, { kind: "reopen" },
];
const make = () => {
  const g = { __manutTaskCalls: [] as MockTaskCall[] };
  const host = new MockTaskHost(g);
  return { host, flow: new PullActionFlow(host), calls: g.__manutTaskCalls };
};
beforeEach(resetReviewAsks);
describe("item 158's exact asks", () => {
  it.each(actions)("$kind names the action and whole words, settles through core once, then consumes once", async (action) => {
    const { host, flow, calls } = make();
    await flow.open({ repo: "o/r", number: 12, action });
    const ask = flow.get().ask!;
    const before = await reviewAskRecord(ask.id);
    expect(before).toMatchObject({ status: "pending", request: { kind: "public_post", revision: 1, detail: ask } });
    expect(calls.map((c) => c.op)).toEqual(["pullActionAsk"]);
    const html = renderToStaticMarkup(<PullActionWords ask={ask} />);
    expect(html).toContain("o/r · Request #12");
    const labels = { reply: "Reply to thread", resolve: "Resolve thread", unresolve: "Reopen thread", lines: "Comment on lines", close: "Close request", reopen: "Reopen request" };
    expect(html).toContain(labels[action.kind]);
    if ("thread" in action) expect(html).toContain("Thread PRRT_thread · Comment PRRC_comment");
    if ("body" in action) expect(html).toContain(action.body.replaceAll("'", "&#x27;"));
    else expect(html).toContain("No message will be sent.");
    if (action.kind === "lines") expect(html).toContain("src/cart.ts:L12-L18 · RIGHT");
    await Promise.all([flow.answer(true), flow.answer(true)]);
    expect(flow.get().done?.outcome).toBe("done");
    expect(calls.filter((c) => c.op === "pullActionWrite")).toHaveLength(1);
    const record = await reviewAskRecord(ask.id);
    expect(record?.status).toBe("decided");
    await expect(host.pullActionSettle(record!)).rejects.toThrow("already_decided");
    expect(await answerPullActionAsk(host, ask.id, true)).toEqual({ ok: false, refused: "already_decided" });
    expect(calls.filter((c) => c.op === "pullActionWrite")).toHaveLength(1);
  });
  it("two Review presses open only one approval", async () => {
    const { flow, calls } = make();
    const request = { repo: "o/r", number: 12, action: actions[0] };
    await Promise.all([flow.open(request), flow.open(request)]);
    expect(calls.filter((c) => c.op === "pullActionAsk")).toHaveLength(1);
    expect((await reviewAskRecord(flow.get().ask!.id))?.status).toBe("pending");
  });
  it("Cancel before an ask calls nothing; Cancel after the ask sends no write and cannot become Yes", async () => {
    const { host, flow, calls } = make();
    await flow.close();
    await flow.open({ repo: "o/r", number: 12, action: actions[0] });
    expect(calls).toEqual([]);
    const next = new PullActionFlow(host);
    await next.open({ repo: "o/r", number: 12, action: actions[0] });
    const id = next.get().ask!.id;
    await next.answer(false);
    await next.answer(true);
    expect(next.get().done?.outcome).toBe("declined");
    expect(calls.filter((c) => c.op === "pullActionWrite")).toEqual([]);
    expect(await answerPullActionAsk(host, id, true)).toMatchObject({ ok: false });
  });
  it("closing a pending read withdraws the eventual ask, and closing a confirmation withdraws core too", async () => {
    const { host, calls } = make();
    const ask = await host.pullActionAsk({ repo: "o/r", number: 12, action: actions[0] });
    let release!: (ask: PullActionAsk) => void;
    // The host's own properties are copied on purpose: only these two of its calls are replaced.
    // oxlint-disable-next-line typescript/no-misused-spread
    const flow = new PullActionFlow({ ...host, pullActionAsk: () => new Promise((resolve) => { release = resolve; }), pullActionWithdraw: (id) => host.pullActionWithdraw(id) });
    const opening = flow.open(ask.request);
    await flow.close(); release(ask); await opening;
    expect(calls.filter((c) => c.op === "pullActionWrite")).toEqual([]);
    expect(await reviewAskRecord(ask.id)).toBeUndefined();
    const next = new PullActionFlow(host);
    await next.open(ask.request);
    const id = next.get().ask!.id;
    await next.close();
    expect((await reviewAskRecord(id))?.status).toBe("withdrawn");
    expect(await answerPullActionAsk(host, id, true)).toMatchObject({ ok: false });
  });
  it("a changed draft cannot alter the stored words; changed or pending approvals reach no write", async () => {
    const { host, flow, calls } = make();
    const action = { ...actions[0] };
    await flow.open({ repo: "o/r", number: 12, action });
    if ("body" in action) action.body = "later word";
    const ask = flow.get().ask!;
    const pending = await reviewAskRecord(ask.id);
    await expect(host.pullActionSettle(pending!)).rejects.toThrow("approval_mismatch");
    expect(calls.filter((c) => c.op === "pullActionWrite")).toEqual([]);
    await flow.answer(true);
    const call = calls.find((c) => c.op === "pullActionWrite");
    expect(call).toMatchObject({ ask: { request: { action: actions[0] } } });
  });
  it("masks before asking and shows a long approved body whole", async () => {
    const { flow } = make();
    const fake = `ghp_${"A".repeat(36)}`;
    await flow.open({ repo: "o/r", number: 12, action: { ...actions[0], kind: "reply", thread: "PRRT_thread", comment: "PRRC_comment", body: `First ${fake}\n${"x".repeat(12000)} Last` } });
    const ask = flow.get().ask!;
    const html = renderToStaticMarkup(<PullActionWords ask={ask} />);
    expect(html).not.toContain(fake);
    expect(html).toContain("x".repeat(12000)); expect(html).toContain(" Last");
  });
  it("shows only a draft before Review this action, and refusals need a new ask", async () => {
    const host = { pullActionAsk: vi.fn(async () => { throw new Error("closed"); }) };
    const html = renderToStaticMarkup(<PullReplyEditor host={host} repo="o/r" number={12} initial={actions[0]} files={[]} onClose={() => {}} onDone={() => {}} />);
    expect(html).toContain("Review this action"); expect(html).not.toContain("Yes, this once");
    expect(host.pullActionAsk).not.toHaveBeenCalled();
    const flow = new PullActionFlow(host);
    await flow.open({ repo: "o/r", number: 12, action: actions[0] });
    expect(flow.get()).toMatchObject({ stage: "draft", error: "closed" });
    expect(refusalWord("closed")).toBe("prs.action.closed");
    expect(refusalWord("permission denied")).toBe("prs.action.noPermission");
    expect(refusalWord("thread_gone")).toBe("prs.action.threadGone");
  });
  it("exposes only ask, exact-record settle and withdrawal in the Tauri adapter", async () => {
    const invoke = vi.fn(async () => ({}));
    const host = new TauriTaskHost();
    Object.assign(host, { core: async () => ({ invoke }) });
    await host.pullActionAsk({ repo: "o/r", number: 12, action: actions[0] });
    await host.pullActionWithdraw("id");
    expect(invoke.mock.calls).toEqual([["pull_action_ask", { request: { repo: "o/r", number: 12, action: actions[0] } }], ["pull_action_withdraw", { id: "id" }]]);
  });
});
