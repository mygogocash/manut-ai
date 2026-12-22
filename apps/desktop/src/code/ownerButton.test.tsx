// @vitest-environment jsdom
// The owner's one button, drawn and pressed (src/code/ownerButton.tsx and the owner's parts of Review.tsx, item 251d): an owner's
// words with no number or stack chip, "Check again" under the read's own limit, the one local timer that takes Merge back without asking
// the host, the merge asked only with its mark, a GitLab method step with no rebase, and the shell's refusal of another head sending the
// view back to read again. Each guard was removed once while writing these tests, and the test named for it failed.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import { setSourceSettings } from "../lib/sourceControl";
import { MockHost, type MockCall, type MockGlobals } from "../sessions/host";
import type { TaskHost } from "../tasks/host";
import { PULLS_MAX_AGE, readReady, readyFor, resetPulls, type LanePull, type ReadyRead } from "../tasks/pulls";
import { NOTHING_SAID, type GhAccounts, type PullReady } from "../tasks/types";
import { nextStep, pressStep, type NextStep } from "./LaneStep";
import { activeAccount, armOwnerTimer, checkAgain, ownerLine, OwnerStepView, OwnerWho, useOwnerClock, useOwnerRead, type OwnerRead } from "./ownerButton";
import { ownerStep, type OwnerStep } from "./ownerStep";
import { ReviewFlow, ReviewView, flowProps, type FlowHost } from "./Review";
import { resetReviewAsks } from "./reviewAsk";
import type { ReviewAsk } from "./source";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};
const WT = "/home/you/.manut/lanes/shop/promptpay-qr";
const A = "a".repeat(40);
const U1 = "2026-12-04T10:00:00Z";
const MIN = 60_000;
const NOW = 50_000_000;

const PULL: LanePull = { source: "github", repo: "you/shop", number: 12, state: "open", title: "Add the PromptPay QR", checks: { passed: 3, failed: 0, pending: 0, total: 3 } };
const said = (over: Partial<PullReady> = {}): PullReady => ({ ...NOTHING_SAID, state: "open", draft: false, head: A, updated: U1, mergeable: "MERGEABLE", status: "CLEAN", review: "approved", checks: { passed: 3, failed: 0, pending: 0, total: 3 }, ...over });
const merge: NextStep = nextStep({ own: true, can: true, canMerge: true, pull: PULL, merged: false });
const readAt = (at: number): ReadyRead => ({ said: said(), readAt: at, headSince: at - 60 * MIN });
const judge = (read: ReadyRead | null, now: number, refused: number | null = null) => ownerStep({ next: merge, source: "github", read, failed: false, refused, now });
const draw = (next: NextStep, step: OwnerStep, told: number | null = null) => renderToString(<OwnerStepView next={next} step={step} onPress={noop} onCheck={noop} told={told} />);

/** A task host whose `ready` answers `said()` and counts its calls. */
function readyHost() {
  const ready = vi.fn(async () => said());
  return { host: { kind: "mock", ready } as unknown as TaskHost, ready };
}

beforeEach(() => {
  resetPulls();
  resetReviewAsks();
});
afterEach(() => {
  setLang("en");
  vi.useRealTimers();
});

describe("in an owner's words", () => {
  it("the two buttons say Send for review and Use this change, and are nextStep's own buttons", () => {
    const review = nextStep({ own: true, can: true, canMerge: true, pull: null, merged: false });
    const r = draw(review, ownerStep({ next: review, source: null, read: null, failed: false, refused: null, now: NOW }));
    expect(words(r)).toBe("Send for review");
    expect(r).toContain('data-step="review"');
    const m = draw(merge, judge(readAt(NOW - MIN), NOW));
    expect(words(m)).toBe("Ready to use Use this change");
    expect(m).toContain('data-step="merge"');
  });

  it("says the request's state without its number or stack chip, and with no link to Tasks", () => {
    for (const s of [judge(readAt(NOW - MIN), NOW), judge(null, NOW), judge(readAt(NOW - 6 * MIN), NOW)]) {
      const html = draw(merge, s);
      expect(words(html)).not.toContain("#12");
      expect(html).not.toContain("lane-step-pull");
      expect(html).not.toContain("stack");
    }
  });

  it("a wait says what it waits for with Check again beside it, and no button", () => {
    const failing = ownerStep({ next: merge, source: "github", read: { ...readAt(NOW - MIN), said: said({ checks: { passed: 1, failed: 1, pending: 0, total: 2 } }) }, failed: false, refused: null, now: NOW });
    const html = draw(merge, failing);
    expect(words(html)).toBe("1 check failed. Ask Kit to fix it. Check again");
    expect(html).not.toContain("lane-step-button");
    expect(words(draw(merge, judge(null, NOW)))).toBe("Checking whether it is ready");
  });

  it("a request read as draft or closed still offers Check again, and one being read does not", () => {
    for (const over of [{ draft: true }, { state: "closed" }] as const) {
      const step = ownerStep({ next: merge, source: "github", read: { ...readAt(NOW - MIN), said: said(over) }, failed: false, refused: null, now: NOW });
      expect(words(draw(merge, step))).toContain("Check again");
    }
    expect(words(draw(merge, judge(null, NOW)))).not.toContain("Check again");
  });

  it("the clock returns the wall clock of this draw, never a later state value", () => {
    const wall = vi.spyOn(Date, "now").mockReturnValueOnce(NOW + MIN).mockReturnValue(NOW - MIN);
    let seen = 0;
    const Probe = () => ((seen = useOwnerClock(null)), null);
    renderToString(<Probe />);
    wall.mockRestore();
    expect(seen).toBe(NOW - MIN);
  });

  it("a stale read, and a Check again pressed inside the limit, say when the app last looked", () => {
    const stale = draw(merge, judge(readAt(NOW - 6 * MIN), NOW));
    expect(stale).toContain("lane-owner-checked");
    expect(words(stale)).toContain("Not checked lately Last checked");
    expect(draw(merge, judge(readAt(NOW - MIN), NOW))).not.toContain("lane-owner-checked");
  });

  it("a draft and a merged branch say so in plain words, with no button", () => {
    const draft = nextStep({ own: true, can: true, canMerge: true, pull: { ...PULL, state: "draft" }, merged: false });
    expect(words(draw(draft, ownerStep({ next: draft, source: "github", read: null, failed: false, refused: null, now: NOW })))).toBe("Draft");
    const merged = nextStep({ own: true, can: true, canMerge: true, pull: null, merged: true });
    expect(words(draw(merged, ownerStep({ next: merged, source: null, read: null, failed: false, refused: null, now: NOW })))).toBe(t("lane.step.merged"));
  });

  it("reads in every language, with no key left showing", () => {
    const waits: OwnerStep[] = [judge(readAt(NOW - MIN), NOW), judge(null, NOW), judge(readAt(NOW - 6 * MIN), NOW)];
    for (const lang of LANGS) {
      setLang(lang);
      for (const s of waits) expect(words(draw(merge, s))).not.toMatch(/lane\.owner/);
      for (const w of ["reading", "failed", "stale", "changed", "closed", "draft", "conflict", "changes", "checks", "newHead", "review", "behind", "blocked", "unknown"] as const)
        expect(ownerLine({ ...judge(null, NOW), wait: w })).not.toMatch(/lane\.owner/);
    }
  });
});

describe("the line over the ask's card", () => {
  const ASK = { kind: "merge", base: "main" } as const;
  it("says who will see it, and that a merge joins the base branch and may be deployed, never that customers will see it", () => {
    expect(words(renderToString(<OwnerWho ask={ASK} />))).toBe("Everyone who can see the repository will see this. The change joins main, and may be deployed from there.");
    expect(words(renderToString(<OwnerWho ask={{ kind: "open", base: "main" }} />))).toBe("Everyone who can see the repository will see this request.");
    for (const lang of LANGS) {
      setLang(lang);
      for (const kind of ["open", "merge"] as const) expect(words(renderToString(<OwnerWho ask={{ kind, base: "main" }} />))).not.toMatch(/customer|client|顧客|お客|고객|客户|顾客|site/i);
    }
  });

  it("the card under it is the one card both views draw", () => {
    const h = shell();
    const flow = new ReviewFlow(h, WT);
    const step = { at: "ask" as const, ask: MERGE, busy: false, why: null };
    const dev = renderToString(<ReviewView {...flowProps(flow, false)} step={step} pull={PULL} links={false} />);
    flow.owner = { markRead: NOW, noRebase: false };
    flow.mark = { head: A };
    const own = renderToString(<ReviewView {...flowProps(flow, false)} step={step} pull={PULL} links={false} />);
    expect(own).toBe(dev);
  });
});

describe("reads, under 251g's limit", () => {
  it("Check again inside the limit reads nothing and says when it last looked; outside it, it reads once", async () => {
    const { host, ready } = readyHost();
    await readReady(host, "github", "you/shop", 12, NOW, "you@github.com");
    expect(ready).toHaveBeenCalledTimes(1);
    expect(await checkAgain(host, "github", "you/shop", 12, NOW + 2 * MIN, "you@github.com")).toBe("told");
    expect(ready).toHaveBeenCalledTimes(1);
    expect(await checkAgain(host, "github", "you/shop", 12, NOW + PULLS_MAX_AGE, "you@github.com")).toBe("read");
    expect(ready).toHaveBeenCalledTimes(2);
    expect(readyFor("github", "you/shop", 12, "you@github.com")?.readAt).toBe(NOW + PULLS_MAX_AGE);
  });

  it("reads as gh's active account on github.com, and as no account for GitLab", () => {
    const accounts = { installed: true, accounts: [
      { host: "ghe.example.com", login: "work", active: true, state: "success", scopes: [] },
      { host: "github.com", login: "old", active: false, state: "success", scopes: [] },
      { host: "github.com", login: "you", active: true, state: "success", scopes: [] },
    ] };
    expect(activeAccount("github", accounts)).toBe("you@github.com");
    expect(activeAccount("gitlab", accounts)).toBeUndefined();
    expect(activeAccount("github", null)).toBeUndefined();
    expect(activeAccount("github", { installed: true, accounts: [] })).toBeUndefined();
  });
});

describe("the one local timer takes Merge back without asking the host", () => {
  it("a lane left open with a fresh read loses its button when that read turns five minutes old, with no other event and no call", async () => {
    vi.useFakeTimers({ now: NOW });
    const { host, ready } = readyHost();
    await readReady(host, "github", "you/shop", 12, NOW);
    const read = readyFor("github", "you/shop", 12)!;
    const first = judge(read, Date.now());
    expect(first.button).toBe("merge");
    let drawn = first;
    const redraw = vi.fn(() => (drawn = judge(read, Date.now())));
    const clear = armOwnerTimer(first.until, Date.now(), redraw);
    vi.advanceTimersByTime(PULLS_MAX_AGE - 1);
    expect(redraw).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(drawn).toMatchObject({ button: null, wait: "stale" });
    expect(ready).toHaveBeenCalledTimes(1);
    clear();
  });

  it("a newer read sets the timer again, and closing the lane clears it", () => {
    vi.useFakeTimers({ now: NOW });
    const old = vi.fn();
    const clearOld = armOwnerTimer(NOW + PULLS_MAX_AGE, NOW, old);
    vi.advanceTimersByTime(3 * MIN);
    // a newer read: its moment replaces the old one, as the hook's effect does when `until` changes
    clearOld();
    const fresh = vi.fn();
    const clearFresh = armOwnerTimer(NOW + 3 * MIN + PULLS_MAX_AGE, Date.now(), fresh);
    vi.advanceTimersByTime(2 * MIN);
    expect(old).not.toHaveBeenCalled();
    expect(fresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3 * MIN);
    expect(fresh).toHaveBeenCalledTimes(1);
    clearFresh();

    const left = vi.fn();
    const clear = armOwnerTimer(Date.now() + MIN, Date.now(), left);
    clear();
    vi.advanceTimersByTime(10 * MIN);
    expect(left).not.toHaveBeenCalled();
    expect(armOwnerTimer(null, Date.now(), left)).toBeTypeOf("function");
  });
});

const ASK0: ReviewAsk = {
  id: "0123456789abcdef0123456789abcdef", kind: "merge", source: "github", repo: "you/shop", remote: "origin", from: "you/shop", branch: "kit/promptpay-qr",
  base: "main", head: A, commits: 2, uncommitted: 0, title: "QR", body: "", number: 12, url: "https://github.com/you/shop/pull/12", method: "merge", subject: "Merge", message: "QR", dropped: 0,
};
const MERGE = ASK0;
function shell() {
  return {
    reviewDraft: vi.fn(async () => null),
    reviewAsk: vi.fn(async () => MERGE),
    reviewMerge: vi.fn(async (_w: string, _n: number, _m: string, _c?: boolean, _mark?: unknown) => MERGE),
    reviewSettle: vi.fn(async () => ({ outcome: "merged" as const, pushed: false, url: MERGE.url, number: 12, step: "", error: "" })),
    reviewWithdraw: vi.fn(async () => undefined),
    laneDiff: vi.fn(async () => null),
  } satisfies FlowHost;
}

describe("the owner's flow asks a merge only with its mark", () => {
  it("with no mark (no Merge offered, or a read that turned old while the step was open) it asks the shell nothing", async () => {
    const h = shell();
    const flow = new ReviewFlow(h, WT);
    flow.pull = PULL;
    flow.owner = { markRead: null, noRebase: false };
    pressStep(flow, "merge");
    await flow.mergeAsk();
    expect(flow.get()).toMatchObject({ at: "method", why: "owner_wait" });
    expect(h.reviewMerge).not.toHaveBeenCalled();
    // the developer's view, with no owner's part, asks as it always did
    flow.owner = null;
    await flow.mergeAsk();
    expect(h.reviewMerge.mock.calls).toEqual([[WT, 12, "merge", false]]);
  });

  it("a GitLab request's method step lists no rebase, and starts from the first method it lists when the person's start was a rebase", async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    setSourceSettings({ mergeMethod: "rebase" });
    try {
      const h = shell();
      const flow = new ReviewFlow(h, WT);
      flow.pull = { ...PULL, source: "gitlab" };
      flow.owner = { markRead: NOW, noRebase: true };
      flow.mark = { head: A };
      pressStep(flow, "merge");
      expect(flow.get()).toMatchObject({ at: "method", method: "merge" });
      const html = renderToString(<ReviewView {...flowProps(flow, false)} pull={flow.pull} links={false} />);
      expect(html).not.toContain('value="rebase"');
      expect(html).toContain('value="squash"');
      // a rebase that reached the step anyway is never asked
      flow.method("rebase");
      await flow.mergeAsk();
      expect(flow.get()).toMatchObject({ at: "method", why: "owner_rebase" });
      expect(h.reviewMerge).not.toHaveBeenCalled();

      // the developer's step lists all three, and starts from the rebase
      const dev = new ReviewFlow(shell(), WT);
      dev.pull = { ...PULL, source: "gitlab" };
      pressStep(dev, "merge");
      expect(dev.get()).toMatchObject({ at: "method", method: "rebase" });
      expect(renderToString(<ReviewView {...flowProps(dev, false)} pull={dev.pull} links={false} />)).toContain('value="rebase"');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("from a press to a settle, with the app's stand-in shell", () => {
  const HEAD = "c".repeat(40);
  function standIn() {
    const review: { head?: string; updated?: string } = { head: HEAD, updated: U1 };
    const g = { __manutLanes: [{ worktree: WT, dir: WT, branch: "kit/promptpay-qr", base: "main", project: "/home/you/code/shop", made: 1 }], __manutSessionCalls: [], __manutReview: { [WT]: review } } as unknown as MockGlobals;
    const asked = () => (g.__manutSessionCalls as MockCall[]).filter((c) => c.op === "review.ask");
    return { g, review, asked };
  }
  /** The owner's view drawing a lane from a read of `HEAD`: its step, and the flow it gives that step's mark. */
  function owned(g: MockGlobals, read: ReadyRead, now: number) {
    const flow = new ReviewFlow(new MockHost(g), WT);
    flow.pull = PULL;
    const give = (at: number) => {
      const s = ownerStep({ next: merge, source: "github", read, failed: false, refused: flow.refusedRead, now: at });
      flow.mark = s.mark;
      flow.owner = { markRead: s.mark ? s.readAt : null, noRebase: false };
      return s;
    };
    return { flow, give, first: give(now) };
  }

  it("the owner's Use this change goes through pressStep, the mark, and one settle", async () => {
    const { g, asked } = standIn();
    const read: ReadyRead = { said: said({ head: HEAD }), readAt: NOW - MIN, headSince: NOW - 60 * MIN };
    const { flow, first } = owned(g, read, NOW);
    expect(first.button).toBe("merge");
    pressStep(flow, first.button!);
    await flow.mergeAsk();
    expect(flow.get()).toMatchObject({ at: "ask", ask: { kind: "merge", number: 12, head: HEAD } });
    expect(asked().map((c) => c.mark)).toEqual([{ head: HEAD }]);
    await flow.answer(true);
    expect(flow.get()).toMatchObject({ at: "closed", kind: "merge", done: { outcome: "merged", number: 12 } });
  });

  it("a push between the button appearing and the ask opening sends it back to read again and wait", async () => {
    const { g, review, asked } = standIn();
    const read: ReadyRead = { said: said({ head: HEAD }), readAt: NOW - MIN, headSince: NOW - 60 * MIN };
    const { flow, give, first } = owned(g, read, NOW);
    expect(first.button).toBe("merge");
    review.head = "d".repeat(40);
    pressStep(flow, "merge");
    await flow.mergeAsk();
    expect(flow.get()).toMatchObject({ at: "method", why: "changed" });
    expect(asked()).toEqual([]);
    expect(flow.refusedRead).toBe(read.readAt);
    // the same read offers nothing now, and the flow has no mark to ask with
    expect(give(NOW)).toMatchObject({ button: null, wait: "changed" });
    await flow.mergeAsk();
    expect(flow.get()).toMatchObject({ at: "method", why: "owner_wait" });
    expect(asked()).toEqual([]);
  });

  it("a head that went from A to B and back to A, judged on no checks, is refused at the ask and waits for a new read", async () => {
    const { g, review, asked } = standIn();
    const read: ReadyRead = { said: said({ head: HEAD, checks: { passed: 0, failed: 0, pending: 0, total: 0 } }), readAt: NOW - MIN, headSince: NOW - 60 * MIN };
    const { flow, give, first } = owned(g, read, NOW);
    expect(first.mark).toEqual({ head: HEAD, updated: U1 });
    review.updated = "2026-12-04T10:09:00Z";
    pressStep(flow, "merge");
    await flow.mergeAsk();
    expect(flow.get()).toMatchObject({ at: "method", why: "changed" });
    expect(asked()).toEqual([]);
    expect(give(NOW).wait).toBe("changed");
  });
});

describe("useOwnerRead refreshes the active account on focus and visibilitychange (UX E01)", () => {
  let el: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
  });

  afterEach(() => {
    act(() => root.unmount());
    el.remove();
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

  const accts = (login: string): GhAccounts => ({
    installed: true,
    accounts: [{ host: "github.com", login, active: true, state: "success", scopes: [] }],
  });

  const flush = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  it("asks ghAccounts(true) again on focus and visibilitychange, switches the cached read to the new account, and drops late answers", async () => {
    const seen: { current: OwnerRead | null } = { current: null };
    let firstFocusResolve!: (a: GhAccounts) => void;
    let call = 0;
    const HEAD_B = "b".repeat(40);
    let readyCall = 0;
    const ghAccounts = vi.fn((fresh?: boolean) => {
      call++;
      if (call === 1) return Promise.resolve(accts("alice"));
      if (call === 2) return new Promise<GhAccounts>((resolve) => { firstFocusResolve = resolve; });
      return Promise.resolve(accts(fresh ? "bob" : "alice"));
    });
    const ready = vi.fn(async () => (++readyCall === 1 ? said({ head: A }) : said({ head: HEAD_B })));
    const host = { kind: "mock", ghAccounts, ready } as unknown as TaskHost;

    function Probe() {
      seen.current = useOwnerRead(PULL, host);
      return null;
    }

    await act(async () => root.render(createElement(Probe)));
    await flush();
    expect(ghAccounts).toHaveBeenCalledTimes(1);
    expect(ghAccounts).toHaveBeenNthCalledWith(1, false);
    expect(seen.current?.read?.said.head).toBe(A);
    expect(readyFor("github", "you/shop", 12, "alice@github.com")?.said.head).toBe(A);

    // Focus triggers a fresh account check (call 2, held pending)
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(ghAccounts).toHaveBeenCalledTimes(2);
    expect(ghAccounts).toHaveBeenNthCalledWith(2, true);

    // Hidden visibilitychange does NOT ask again
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(ghAccounts).toHaveBeenCalledTimes(2);

    // Visible visibilitychange asks again (call 3, resolves immediately to bob and reads under bob's key)
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(ghAccounts).toHaveBeenCalledTimes(3);
    expect(ghAccounts).toHaveBeenNthCalledWith(3, true);
    expect(seen.current?.read?.said.head).toBe(HEAD_B);
    expect(readyFor("github", "you/shop", 12, "bob@github.com")?.said.head).toBe(HEAD_B);

    // Resolving the older focus request (call 2) with "stale-alice" must be dropped
    await act(async () => {
      firstFocusResolve(accts("stale-alice"));
    });
    await flush();
    expect(seen.current?.read?.said.head).toBe(HEAD_B);
    expect(readyFor("github", "you/shop", 12, "stale-alice@github.com")).toBeNull();
  });
});
