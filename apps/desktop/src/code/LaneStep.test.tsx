// The lane's next step (src/code/LaneStep.tsx, item 167e): the one dark button names the step the branch is at (Put up for review with
// no request, Merge once one is open, none once it merged or while it is a draft), the request's state beside it in Tasks' words, the
// board's two tags in the header, and a press that opens exactly item 75's ask (Review.tsx `ReviewFlow`) and sends nothing until
// approval-core settled it. No state offers a Commit, a Push or a Discard.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import type { LanePull } from "../tasks/pulls";
import { resetPulls } from "../tasks/pulls";
import type { LaneStatus } from "./lane";
import { HEAD_TAGGED, laneMarkOf, tagTone } from "./laneMark";
import { LaneHeadTags, LaneHeadTagsView, LaneStepView, nextStep, pressStep, requestWords, type NextStep, type NextStepInput } from "./LaneStep";
import { MockHost, type MockCall, type MockGlobals } from "../sessions/host";
import { setProjectSource, setSourceSettings } from "../lib/sourceControl";
import { ReviewFlow, useReviewFlow, type FlowHost } from "./Review";
import { resetReviewAsks, reviewAskRecord } from "./reviewAsk";
import type { MergeMark, ReviewAsk, ReviewDone } from "./source";
import { withoutTags } from "../withoutTags";

const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};
const WT = "/home/you/.manut/lanes/shop/promptpay-qr";

const PULL: LanePull = { source: "github", repo: "you/shop", number: 12, state: "open", title: "Add the PromptPay QR", checks: { passed: 3, failed: 0, pending: 0, total: 3 } };
const checks = (passed: number, failed: number, pending: number) => ({ passed, failed, pending, total: passed + failed + pending });

const ASK: ReviewAsk = {
  id: "0123456789abcdef0123456789abcdef",
  kind: "open",
  source: "github",
  repo: "you/shop",
  remote: "origin",
  from: "",
  branch: "kit/promptpay-qr",
  base: "main",
  head: "a".repeat(40),
  commits: 2,
  uncommitted: 0,
  title: "PromptPay QR",
  body: "- Draw the QR\n- Read the amount",
  number: 0,
  url: "",
  method: "",
  subject: "",
  message: "",
  dropped: 0,
};
const MERGE: ReviewAsk = { ...ASK, id: "f".repeat(32), kind: "merge", from: "you/shop", number: 12, url: "https://github.com/you/shop/pull/12", method: "merge", subject: "Merge pull request #12 from kit/promptpay-qr", message: "Add the PromptPay QR" };
const OPENED: ReviewDone = { outcome: "opened", pushed: true, url: "https://github.com/you/shop/pull/12", number: 12, step: "", error: "" };

/** Every branch state the brief names, with the button and the words the top bar must show. */
const STATES: { name: string; in: Partial<NextStepInput>; button: "review" | "merge" | null; says: string[] }[] = [
  { name: "no request", in: {}, button: "review", says: [] },
  { name: "open, checks running", in: { pull: { ...PULL, checks: checks(1, 0, 2) } }, button: "merge", says: ["#12", "2 running"] },
  { name: "open, checks passing", in: { pull: PULL }, button: "merge", says: ["#12", "Checks passed"] },
  { name: "open, checks failing", in: { pull: { ...PULL, checks: checks(2, 1, 0) } }, button: "merge", says: ["#12", "1 failing"] },
  { name: "open, review asked", in: { pull: { ...PULL, review: "required" } }, button: "merge", says: ["#12", "Checks passed", "Review needed"] },
  { name: "merged", in: { merged: true }, button: null, says: ["Pull request merged"] },
  { name: "draft", in: { pull: { ...PULL, state: "draft" } }, button: null, says: ["#12", "Draft"] },
];
const input = (over: Partial<NextStepInput>): NextStepInput => ({ own: true, can: true, canMerge: true, pull: null, merged: false, ...over });
const drawStep = (next: NextStep, open = false) => renderToString(<LaneStepView next={next} open={open} onPress={noop} />);

/** A stand-in shell that records what it was asked: reads answer, asks answer the shell's ask, and a settle answers what it ran. */
function shell() {
  return {
    reviewDraft: vi.fn(async (_w: string) => ({ branch: "kit/promptpay-qr", base: "main", commits: ["Read the amount", "Draw the QR"], count: 2 })),
    reviewAsk: vi.fn(async (_w: string, _t: string, _b: string) => ASK),
    reviewMerge: vi.fn(async (_w: string, _n: number, _m: string, _c?: boolean) => MERGE),
    reviewSettle: vi.fn(async (_id: string, yes: boolean): Promise<ReviewDone> => (yes ? OPENED : { outcome: "declined", pushed: false, url: "", number: 0, step: "", error: "" })),
    reviewWithdraw: vi.fn(async (_id: string) => undefined),
    laneDiff: vi.fn(async () => null),
  } satisfies FlowHost;
}
/** What reached the shell that could write: an ask made, or a settle. */
const writesAsked = (h: ReturnType<typeof shell>) => h.reviewAsk.mock.calls.length + h.reviewMerge.mock.calls.length + h.reviewSettle.mock.calls.length;
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  resetReviewAsks();
  resetPulls();
});
afterEach(() => setLang("en"));

describe("the one button names the step the branch is at", () => {
  for (const s of STATES) {
    it(`${s.name}: ${s.button ?? "no button"}`, () => {
      const next = nextStep(input(s.in));
      expect(next.button).toBe(s.button);
      const html = drawStep(next);
      const text = words(html);
      if (s.button) {
        // one primary button (the kit's, item 328), and only one
        expect(html.match(/data-testid="lane-step-button"/g)).toHaveLength(1);
        expect(html).toMatch(/class="k-btn k-primary ss-step-btn"/);
        expect(html).toContain(`data-step="${s.button}"`);
        expect(text).toContain(t(s.button === "merge" ? "prs.merge" : "review.start"));
      } else {
        expect(html).not.toContain("lane-step-button");
      }
      for (const w of s.says) expect(text, s.name).toContain(w);
    });
  }

  it("offers nothing for a lane with no folder of its own, or a shell that cannot ask", () => {
    expect(nextStep(input({ own: false }))).toEqual({ button: null, pull: null, merged: false });
    expect(nextStep(input({ can: false, pull: PULL }))).toEqual({ button: null, pull: null, merged: false });
    expect(drawStep(nextStep(input({ own: false })))).toBe("");
    // an open request on a shell that cannot ask to merge is said, with no button
    expect(nextStep(input({ canMerge: false, pull: PULL }))).toMatchObject({ button: null, pull: PULL });
  });

  it("puts an open request first, a merged branch's new request included", () => {
    expect(nextStep(input({ merged: true, pull: PULL })).button).toBe("merge");
  });

  it("says the request's state as Tasks says it, and nothing it was not told", () => {
    expect(requestWords({ ...PULL, checks: checks(0, 0, 0) }).map((w) => w.text)).toEqual([t("prs.checks.none")]);
    // a request the app noted itself as it opened it: no checks are known yet, so none are said
    expect(requestWords({ ...PULL, checks: null })).toEqual([]);
    expect(requestWords({ ...PULL, review: "approved", conflict: true }).map((w) => [w.id, w.tone])).toEqual([
      ["checks", "ok"],
      ["review", "none"],
      ["conflict", "fail"],
    ]);
    expect(requestWords({ ...PULL, checks: checks(1, 1, 1) })[0]).toMatchObject({ tone: "fail" });
    expect(
      requestWords({
        ...PULL,
        checks: {
          passed: 1,
          failed: 1,
          pending: 0,
          total: 2,
          items: [
            { name: "lint", state: "failed" },
            { name: "Tests", state: "passed" },
          ],
        },
      })[0],
    ).toEqual({ id: "checks", text: "lint failed", tone: "fail" });
    expect(requestWords({ ...PULL, checks: checks(1, 0, 1) })[0]).toMatchObject({ tone: "run" });
  });

  it("says whether its panel is open, and the request's number opens it in Tasks", () => {
    expect(drawStep(nextStep(input({})), true)).toContain('aria-expanded="true"');
    expect(drawStep(nextStep(input({})), false)).toContain('aria-expanded="false"');
    const html = drawStep(nextStep(input({ pull: PULL })));
    expect(html).toMatch(/data-testid="lane-step-pull"[^>]*>#12</);
    expect(html).toContain(`title="${t("lane.prTip")}"`);
    // the number alone is short for the header; its name to a screen reader is the whole of it
    expect(html).toContain('aria-label="Pull request #12"');
  });

  it("reads in every language, with no key left showing", () => {
    for (const l of LANGS) {
      setLang(l);
      for (const s of STATES) {
        const text = words(drawStep(nextStep(input(s.in))));
        expect(text, `${l} ${s.name}`).not.toMatch(/\b(lane|prs|review|tasks)\.[a-z]/);
      }
    }
  });
});

describe("no state offers a Commit, a Push or a Discard", () => {
  // the visible name of every button the top bar or its tags draw, in every state
  const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => words(m[1]));
  const testIds = (html: string) => [...html.matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1]);
  const STATUSES: LaneStatus[] = ["needs_you", "working", "failed", "reverted", "checked", "tests_failed", "unconfirmed", "not_run"];

  it("in the button and the request's state, open or not", () => {
    for (const s of STATES)
      for (const open of [false, true]) {
        const html = drawStep(nextStep(input(s.in)), open);
        for (const b of buttons(html)) expect(b, s.name).not.toMatch(/\b(commit|push|discard)\b/i);
        for (const id of testIds(html)) expect(id, s.name).not.toMatch(/\b(commit|push|discard)\b/i);
        // a press alone opens a step; the ask's own Yes is never in the header
        expect(html).not.toContain("review-yes");
      }
  });

  it("in the header's tags, whatever the lane's state", () => {
    for (const status of STATUSES) {
      const html = renderToString(<LaneHeadTagsView branch={{ name: "kit/promptpay-qr", kind: "own", base: "main" }} status={status} line={null} />);
      expect(buttons(html)).toEqual([]);
      for (const id of testIds(html)) expect(id).not.toMatch(/\b(commit|push|discard)\b/i);
    }
  });
});

describe("a press opens exactly item 75's ask, and nothing is sent until it is settled", () => {
  it("Put up for review: the press opens the draft (a read), Ask opens the shell's ask in approval-core, and only a Yes reaches the settle", async () => {
    const h = shell();
    const flow = new ReviewFlow(h, WT);
    flow.title = "PromptPay QR";
    pressStep(flow, "review");
    expect(flow.get().at).toBe("draft");
    await settle();
    // the draft's words come from the lane's commits, as the row's link makes them
    expect(flow.get()).toMatchObject({ at: "draft", title: "PromptPay QR", body: "- Draw the QR\n- Read the amount", busy: false });
    expect(h.reviewDraft).toHaveBeenCalledWith(WT);
    expect(writesAsked(h)).toBe(0);
    expect(await reviewAskRecord(ASK.id)).toBeUndefined();

    await flow.ask();
    expect(h.reviewAsk.mock.calls).toEqual([[WT, "PromptPay QR", "- Draw the QR\n- Read the amount"]]);
    expect(flow.get()).toMatchObject({ at: "ask", ask: ASK });
    // the shell's own ask, opened as item 75 opens it: the owner's public_post, yes this once or no
    const rec = await reviewAskRecord(ASK.id);
    expect(rec?.status).toBe("pending");
    expect(rec?.request).toMatchObject({ kind: "public_post", detail: ASK });
    expect(h.reviewSettle).not.toHaveBeenCalled();

    await flow.answer(true);
    expect(h.reviewSettle.mock.calls).toEqual([[ASK.id, true]]);
    expect((await reviewAskRecord(ASK.id))?.status).toBe("decided");
    expect(flow.get()).toMatchObject({ at: "closed", kind: "open", done: { outcome: "opened", number: 12 } });
    // settled once: another answer reaches nothing
    await flow.answer(true);
    expect(h.reviewSettle).toHaveBeenCalledTimes(1);
  });

  it("Merge: the press opens the method and asks the shell nothing; Ask names the request; a No settles it and runs nothing", async () => {
    const h = shell();
    const flow = new ReviewFlow(h, WT);
    flow.pull = PULL;
    pressStep(flow, "merge");
    expect(flow.get()).toMatchObject({ at: "method", method: "merge" });
    await settle();
    expect(writesAsked(h) + h.reviewDraft.mock.calls.length).toBe(0);

    await flow.mergeAsk();
    expect(h.reviewMerge.mock.calls).toEqual([[WT, 12, "merge", false]]);
    expect(flow.get()).toMatchObject({ at: "ask", ask: MERGE });
    expect(h.reviewSettle).not.toHaveBeenCalled();

    await flow.answer(false);
    expect(h.reviewSettle.mock.calls).toEqual([[MERGE.id, false]]);
    expect(flow.get()).toEqual({ at: "closed", kind: "merge", done: null });
  });

  it("a second press while a step is open starts nothing over, and closing takes a waiting ask back", async () => {
    const h = shell();
    const flow = new ReviewFlow(h, WT);
    flow.pull = PULL;
    pressStep(flow, "review");
    await settle();
    flow.edit({ title: "My own words" });
    pressStep(flow, "review");
    pressStep(flow, "merge");
    expect(flow.get()).toMatchObject({ at: "draft", title: "My own words" });
    expect(h.reviewDraft).toHaveBeenCalledTimes(1);

    await flow.ask();
    pressStep(flow, "merge");
    expect(flow.get().at).toBe("ask");
    flow.close();
    expect(flow.get()).toEqual({ at: "closed" });
    // taken back on both sides: approval-core first, then the shell
    await settle();
    expect(h.reviewWithdraw).toHaveBeenCalledWith(ASK.id);
    expect((await reviewAskRecord(ASK.id))?.status).not.toBe("pending");
    expect(h.reviewSettle).not.toHaveBeenCalled();
  });

  it("asks a host that keeps its own state as its own methods: the app's stand-in shell, from the press to the settle", async () => {
    // the stand-in reads its lanes and its asks through `this`, as the Mac's shell bridge reads its own: a step that called a host's
    // method apart from the host would fail here, and did in the browser before this test
    const g = { __manutLanes: [{ worktree: WT, dir: WT, branch: "kit/promptpay-qr", base: "main", project: "/home/you/code/shop", made: 1 }], __manutSessionCalls: [] } as unknown as MockGlobals;
    const flow = new ReviewFlow(new MockHost(g), WT);
    flow.title = "PromptPay QR";
    pressStep(flow, "review");
    await settle();
    expect(flow.get()).toMatchObject({ at: "draft", title: "Work in this lane" });
    await flow.ask();
    expect(flow.get()).toMatchObject({ at: "ask", ask: { kind: "open", repo: "you/shop", branch: "kit/promptpay-qr" } });
    const ops = () => ((g as unknown as { __manutSessionCalls: { op: string }[] }).__manutSessionCalls ?? []).map((c) => c.op);
    expect(ops()).toContain("review.ask");
    expect(ops()).not.toContain("review.settle");
    await flow.answer(true);
    expect(ops().filter((o) => o === "review.settle")).toHaveLength(1);
    expect(flow.get()).toMatchObject({ at: "closed", done: { outcome: "opened" } });

    const merging = new ReviewFlow(new MockHost(g), WT);
    merging.pull = { ...PULL, repo: "you/shop" };
    pressStep(merging, "merge");
    await merging.mergeAsk();
    expect(merging.get()).toMatchObject({ at: "ask", ask: { kind: "merge", number: 12 } });
    expect(ops().filter((o) => o === "review.settle")).toHaveLength(1);
    merging.close();
  });

  it("the shell's refusal of an ask is said in words, and nothing is opened in approval-core", async () => {
    const h = { ...shell(), reviewAsk: vi.fn(async () => Promise.reject(new Error("not_signed_in"))) };
    const flow = new ReviewFlow(h, WT);
    pressStep(flow, "review");
    await settle();
    await flow.ask();
    expect(flow.get()).toMatchObject({ at: "draft", why: "not_signed_in" });
    expect(await reviewAskRecord(ASK.id)).toBeUndefined();
    expect(h.reviewSettle).not.toHaveBeenCalled();
  });
});

describe("a merge asked from the owner's view carries the view's mark, and the ask keeps it (item 251h)", () => {
  const HEAD = "c".repeat(40);
  const T1 = "2026-12-03T10:00:00Z";
  const MARK: MergeMark = { head: HEAD, updated: T1 };

  /** The app's stand-in shell with one lane whose request is at `HEAD`, updated at `T1`; `review` is what the host says now. */
  function standIn() {
    const review: { source?: "github" | "gitlab"; head?: string; updated?: string; owner?: string } = { head: HEAD, updated: T1 };
    const g = { __manutLanes: [{ worktree: WT, dir: WT, branch: "kit/promptpay-qr", base: "main", project: "/home/you/code/shop", made: 1 }], __manutSessionCalls: [], __manutReview: { [WT]: review } } as unknown as MockGlobals;
    const asked = () => (g.__manutSessionCalls as MockCall[]).filter((c) => c.op === "review.ask");
    /** A lane's flow as a view draws it: `mark` is the owner's view's, null the developer's. */
    const flow = (mark: MergeMark | null) => {
      const f = new ReviewFlow(new MockHost(g), WT);
      f.pull = PULL;
      f.mark = mark;
      f.mergeStart();
      return f;
    };
    return { review, asked, flow };
  }

  it("the owner's view's flow sends its mark with the ask, and the developer's sends exactly today's four arguments", async () => {
    const h = shell();
    const owner = new ReviewFlow(h, WT);
    owner.pull = PULL;
    owner.mark = MARK;
    pressStep(owner, "merge");
    await owner.mergeAsk();
    expect(h.reviewMerge.mock.calls).toEqual([[WT, 12, "merge", false, MARK]]);
    owner.close();

    const d = shell();
    const developer = new ReviewFlow(d, WT);
    developer.pull = PULL;
    pressStep(developer, "merge");
    await developer.mergeAsk();
    expect(d.reviewMerge.mock.calls).toEqual([[WT, 12, "merge", false]]);
    // not even an empty fifth one
    expect(d.reviewMerge.mock.calls[0]).toHaveLength(4);
    developer.close();
  });

  it("a switch of view after the ask leaves the ask as it was: nothing is asked again or taken back, and the Yes settles it once by its id", async () => {
    const h = shell();
    const flow = new ReviewFlow(h, WT);
    flow.pull = PULL;
    flow.mark = MARK;
    pressStep(flow, "merge");
    await flow.mergeAsk();
    expect(flow.get()).toMatchObject({ at: "ask", ask: MERGE });
    // the person switches to the developer's view, which draws the same flow with no mark
    flow.mark = null;
    await settle();
    expect(h.reviewWithdraw).not.toHaveBeenCalled();
    expect(h.reviewMerge).toHaveBeenCalledTimes(1);
    expect((await reviewAskRecord(MERGE.id))?.status).toBe("pending");
    await flow.answer(true);
    expect(h.reviewSettle.mock.calls).toEqual([[MERGE.id, true]]);
  });

  it("with the app's stand-in shell: the owner's rule stops the ask, the same request is asked without the mark, and the stand-in writes the mark down", async () => {
    const { review, asked, flow } = standIn();
    review.owner = "checks_failed";
    const marked = flow(MARK);
    await marked.mergeAsk();
    expect(marked.get()).toMatchObject({ at: "method", why: "cannot_merge:checks_failed" });
    expect(asked()).toEqual([]);

    const plain = flow(null);
    await plain.mergeAsk();
    expect(plain.get()).toMatchObject({ at: "ask", ask: { kind: "merge", number: 12, head: HEAD } });
    await plain.answer(true);
    expect(plain.get()).toMatchObject({ at: "closed", kind: "merge", done: { outcome: "merged", number: 12 } });

    review.owner = undefined;
    const ok = flow(MARK);
    await ok.mergeAsk();
    expect(ok.get()).toMatchObject({ at: "ask" });
    // the developer's ask carries no mark, the owner's carries the view's
    expect(asked().map((c) => c.mark)).toEqual([undefined, MARK]);
    expect("mark" in asked()[0]!).toBe(false);
    ok.close();
  });

  it("with the app's stand-in shell: the Yes reads the request by the owner's rule again, whatever the view is by then", async () => {
    const { review, flow } = standIn();
    // asked from the owner's view, then a check failed and the person switched to the developer's view: nothing is merged
    const owner = flow(MARK);
    await owner.mergeAsk();
    expect(owner.get()).toMatchObject({ at: "ask" });
    owner.mark = null;
    review.owner = "checks_failed";
    await owner.answer(true);
    expect(owner.get()).toMatchObject({ at: "closed", kind: "merge", done: { outcome: "failed", step: "check", error: "cannot_merge:checks_failed" } });

    // asked from the developer's view, then the person switched to the owner's: it merges by today's rule, as it was asked
    const developer = flow(null);
    await developer.mergeAsk();
    developer.mark = MARK;
    await developer.answer(true);
    expect(developer.get()).toMatchObject({ at: "closed", kind: "merge", done: { outcome: "merged" } });
  });

  it("with the app's stand-in shell: a push after the view judged, a changed update time, a GitLab rebase and an unreadable mark are refused, with nothing asked", async () => {
    const { review, asked, flow } = standIn();
    // a push between the button and the ask
    review.head = "d".repeat(40);
    const pushed = flow({ head: HEAD });
    await pushed.mergeAsk();
    expect(pushed.get()).toMatchObject({ at: "method", why: "changed" });
    // back at the mark's head, but updated since the view judged it on no checks
    review.head = HEAD;
    review.updated = "2026-12-03T10:07:00Z";
    const later = flow(MARK);
    await later.mergeAsk();
    expect(later.get()).toMatchObject({ at: "method", why: "changed" });
    // a mark with no update time holds the head only
    const headOnly = flow({ head: HEAD });
    await headOnly.mergeAsk();
    expect(headOnly.get()).toMatchObject({ at: "ask" });
    headOnly.close();
    const before = asked().length;

    review.source = "gitlab";
    const rebase = flow({ head: HEAD });
    rebase.method("rebase");
    await rebase.mergeAsk();
    expect(rebase.get()).toMatchObject({ at: "method", why: "owner_rebase" });
    const unread = flow({ head: "not-a-commit" });
    await unread.mergeAsk();
    expect(unread.get()).toMatchObject({ at: "method", why: "bad_mark" });
    expect(asked()).toHaveLength(before);
  });

  it("the view gives the flow its mark as it draws it: what it is given, and none when it is given none (useReviewFlow)", () => {
    const seen: { flow?: ReviewFlow } = {};
    function View({ mark }: { mark?: MergeMark }) {
      seen.flow = useReviewFlow(WT, "PromptPay QR", PULL, "/home/you/code/shop", mark);
      return null;
    }
    renderToString(<View />);
    expect(seen.flow?.mark).toBeNull();
    renderToString(<View mark={MARK} />);
    expect(seen.flow?.mark).toEqual(MARK);
  });
});

describe("a merge starts from its project's own source control choices (item 99)", () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("starts on the project's method and sends its own credits choice, and follows every project's for a project that set none", async () => {
    setSourceSettings({ mergeMethod: "rebase", dropCredits: false });
    setProjectSource("/home/you/code/shop", { mergeMethod: "squash", dropCredits: true });
    const h = shell();
    const flow = new ReviewFlow(h, WT, "/home/you/code/shop");
    flow.pull = PULL;
    flow.mergeStart();
    expect(flow.get()).toMatchObject({ at: "method", method: "squash" });
    await flow.mergeAsk();
    // the ask is the shell's, as always: only what it starts with and the credits line differ, and nothing is sent until a Yes
    expect(h.reviewMerge).toHaveBeenCalledWith(WT, PULL.number, "squash", true);
    expect(h.reviewSettle).not.toHaveBeenCalled();
    flow.close();

    const other = shell();
    const follows = new ReviewFlow(other, WT, "/home/you/code/site");
    follows.pull = PULL;
    follows.mergeStart();
    expect(follows.get()).toMatchObject({ at: "method", method: "rebase" });
    await follows.mergeAsk();
    expect(other.reviewMerge).toHaveBeenCalledWith(WT, PULL.number, "rebase", false);
    follows.close();

    // a flow made with no project, as before, follows every project's
    const none = new ReviewFlow(shell(), WT);
    none.mergeStart();
    expect(none.get()).toMatchObject({ method: "rebase" });
  });

  it("goes back to the project's method from the ask, as it started", async () => {
    setProjectSource("/home/you/code/shop", { mergeMethod: "squash" });
    const flow = new ReviewFlow(shell(), WT, "/home/you/code/shop");
    flow.pull = PULL;
    flow.mergeStart();
    await flow.mergeAsk();
    flow.change();
    expect(flow.get()).toMatchObject({ at: "method" });
    flow.close();
  });
});

describe("the header's tags", () => {
  const own = { name: "kit/promptpay-qr", kind: "own" as const, base: "main" };
  /** The attributes of the element with this test id, read back from the markup in whatever order they were written. */
  const attrs = (html: string, id: string): Record<string, string> => {
    const open = html.match(new RegExp(`<[a-z]+ [^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
    return Object.fromEntries([...open.matchAll(/([a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  };
  /** What the kit's tag holds after its dot (a mark's words), which a screen reader reads and the dot is not. */
  const DOT = '<i aria-hidden="true"></i>';

  it("draw the branch as quiet code text, with where it was made, and the lane's state as the kit's tag", () => {
    const html = renderToString(<LaneHeadTagsView branch={own} status="checked" passed={14} line={{ key: "lane.line.editedNRanN", vars: { files: 3, tests: 14 } }} />);
    // a branch is a name and not a state, so it is no tag and wears no dot
    expect(attrs(html, "lane-head-branch")).toMatchObject({ class: "lane-branch", title: "Made from main. Kit never pushes or merges from here.", "data-kind": "own" });
    expect(html).toMatch(/data-testid="lane-head-branch"[^>]*>kit\/promptpay-qr</);
    // the lane's one tag, with the count (item 250): the mark's tone, and the tag's own that draws it
    expect(attrs(html, "lane-head-state")).toMatchObject({ class: "k-tag", "data-status": "checked", "data-mark": "ok", "data-tone": "ok" });
    expect(html).toContain(`${DOT}Checked: 14 tests passed<`);
    // what the state means, as the row's line says it, is the tag's tooltip
    expect(html).toContain(`title="${t("lane.line.editedNRanN", { files: 3, tests: 14 })}"`);
    expect(html).toContain('title="Edited 3 files and ran 14 tests."');
    const failed = renderToString(<LaneHeadTagsView branch={own} status="tests_failed" line={null} />);
    expect(attrs(failed, "lane-head-state")).toMatchObject({ class: "k-tag", "data-mark": "err", "data-tone": "bad" });
    expect(failed).toContain(`${DOT}Tests failed<`);
  });

  it("say only Checked when the run gave no count, and the count of one test in its own words", () => {
    expect(renderToString(<LaneHeadTagsView branch={own} status="checked" passed={null} line={null} />)).toContain(`${DOT}Checked<`);
    expect(renderToString(<LaneHeadTagsView branch={own} status="checked" line={null} />)).toContain(`${DOT}Checked<`);
    expect(renderToString(<LaneHeadTagsView branch={own} status="checked" passed={1} line={null} />)).toContain(`${DOT}Checked: 1 test passed<`);
    // a state that is not Checked says no count, whatever it is handed
    const failed = renderToString(<LaneHeadTagsView branch={own} status="tests_failed" passed={14} line={null} />);
    expect(attrs(failed, "lane-head-state")["data-status"]).toBe("tests_failed");
    expect(failed).toContain(`${DOT}Tests failed<`);
  });

  it("are the lane's one mark in the header (item 167b): the same tone and words as the band's tag and the menu's dot, for every state it says", () => {
    for (const status of HEAD_TAGGED) {
      const mark = laneMarkOf(status);
      const html = renderToString(<LaneHeadTagsView branch={own} status={status} line={null} />);
      expect(attrs(html, "lane-head-state"), status).toMatchObject({ class: "k-tag", "data-status": status, "data-mark": mark.tone || "plain", "data-tone": tagTone(mark.tone) });
      expect(html, status).toContain(`${DOT}${t(mark.words)}<`);
    }
  });

  it("leave Working, Needs you and an ending to the header's own words", () => {
    for (const status of ["working", "needs_you", "failed"] as const) {
      const html = renderToString(<LaneHeadTagsView branch={own} status={status} line={null} />);
      expect(html).toContain("lane-head-branch");
      expect(html).not.toContain("lane-head-state");
      expect(renderToString(<LaneHeadTagsView branch={null} status={status} line={null} />)).toBe("");
    }
  });

  // item 251b: the branch is the code's and the owner's header leaves it out; the lane's state is Kit's and stays
  it("draw the state alone when the branch is left out, for every state the header tags", () => {
    for (const status of HEAD_TAGGED) {
      const html = renderToString(<LaneHeadTagsView branch={null} status={status} line={null} />);
      expect(html, status).not.toContain("lane-head-branch");
      expect(html, status).toContain(`data-testid="lane-head-state"`);
    }
  });

  it("are drawn live with the branch by default, and without it when the view is the owner's", () => {
    const rec = { id: "s1", agent: "claude", cwd: "/home/you/code/shop", startedAt: 1, status: "running", view: "chat", lane: { name: "kit/promptpay-qr", base: "main" } } satisfies Parameters<typeof LaneHeadTags>[0]["rec"];
    const tags = (extra: { showBranch?: boolean } = {}) => renderToString(<LaneHeadTags rec={rec} agent="Claude Code" chatKey="agent:s1" live={{ branch: "kit/promptpay-qr" }} turn={null} needs={false} {...extra} />);
    for (const html of [tags(), tags({ showBranch: true })]) expect(html).toMatch(/data-testid="lane-head-branch"[^>]*>kit\/promptpay-qr</);
    expect(tags({ showBranch: false })).not.toContain("lane-head-branch");
  });
});
