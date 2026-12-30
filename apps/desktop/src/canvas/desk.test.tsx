// @vitest-environment jsdom
// Member's desk and around-the-desk tests (items 384a and 384d):
// - Five-locale copy parity and wording hygiene (deskCopy.ts)
// - Auto-open once when work starts, stay closed once dismissed, sign-out reset via forgetShop, workspace-switch guard,
//   multi-fresh-job non-shadowing, and composer focus retention (initial auto-open AND auto-open over an already-mounted canvas)
// - Page in hand (no raw developer tool strings), colleague headline (no duplicate step/summary/stopped rows),
//   finished-step lookback + Back to now + clearing lookback on non-done step click + visible deduped step numbers
// - Defense-in-depth maskSecrets across deskPageInHand, deskHeadline, and deskDoneTitle
// - Truthful typed-while-working copy: never claims "{who} has read this." on Stop/fail/pause/proposed or live service,
//   accurate recipient attribution (`job.askTo`), and `"approved"` stage alignment
// - Completed one-line chat summary that reopens the desk
// - DESK_MANY_ENABLED stays strictly false
// - Around the desk (384d): pressable questions with Other + non-approval boundary (covering send/post/pay/delete)
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Cards from "../chat/cards/Cards.slot";
import { Timeline } from "../chat/parts/Timeline";
import { setLang, type Lang } from "../i18n";
import type { Bot } from "../lib/protocol";
import { REPLAY_START, WRONG_START } from "../pages/jobActions";
import * as runtime from "../runtime";
import { forgetShop } from "../runtime/http";
import type { Job, JobRow } from "../runtime/mission";
import { getStore, type ClarifyItem } from "../state/store";
import { CanvasHost } from "./CanvasHost";
import { DESK_MANY_ENABLED, isDeskManyEnabled } from "./DeskMany";
import { JobCanvas, JobView } from "./JobCanvas";
import {
  clearDeskAutoOpenPending,
  isDeskAutoOpenPending,
  isDeskDismissed,
  markDeskAutoOpened,
  markDeskDismissed,
  resetDeskAutoOpen,
  shouldAutoOpenDesk,
} from "./deskAutoOpen";
import { DESK_COPY, deskText, type DeskKey } from "./deskCopy";
import { chatWorkingNotice, dedupeKnownSteps, deskDoneTitle, deskHeadline, deskPageInHand, deskTypedNotice } from "./deskState";
import { canvasSteps } from "./steps";
import { resetStopQueue } from "./stopQueue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOCALES: readonly Lang[] = ["en", "th", "ja", "ko", "zh"];
const POLITE_PARTICLES = /ครับ|ค่ะ|คะ|นะครับ|นะคะ/;
const PLACEHOLDER_RE = /\{(\w+)\}/g;
const RETIRED_EN = /\b(bots?|threads?|teammates?|agents?|conversations?|gateways?|runtimes?|vaults?|outposts?|operators?|hosts?|tokens?|sessions?|shops?)\b/i;

const placeholdersOf = (text: string): string[] => [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).sort();

const NOW = Date.UTC(2026, 11, 30, 9, 0);
const S = NOW / 1000;
const CHAT = "fold:buddy:cht-desk";
const JOB_ID = "desk-job-1";

const makeBot = (name: string, display_name: string): Bot => ({
  name,
  display_name,
  description: "",
  is_default: name === "buddy",
  model: "m",
  provider: "p",
  status: "online",
  running: false,
  paused: false,
});

const TEAM = [makeBot("buddy", "Manut"), makeBot("nam", "Nam"), makeBot("pim", "Pim")];
const MANUT_CHAT: Bot = { ...TEAM[0], name: CHAT };

function makeJob(over: Partial<Job> = {}): Job {
  return {
    id: JOB_ID,
    title: "Replies about delivery dates",
    bot: "nam",
    stage: "working",
    at: S,
    rev: 1,
    goal: "Check waiting customer questions and prepare replies.",
    again: null,
    steps: [{ stage: "working", at: S }],
    summary: "Working on waiting customer questions.",
    recipients: [],
    costSatang: 12,
    tookSeconds: null,
    trace: [
      {
        tool: "messages.read",
        found: "Read 3 waiting messages",
        ms: 600,
        costSatang: 0,
        tokens: null,
        result: "pass",
        saw: "Customer Ploy asked when order #402 ships.",
      },
      {
        tool: "reply.draft",
        found: "Writing reply for Ploy",
        ms: 900,
        costSatang: 12,
        tokens: 240,
        result: "running",
        saw: "Order #402 ships tomorrow morning with tracking.",
      },
    ],
    ...over,
  };
}

describe("deskCopy five-locale parity and wording rules (384a + 384d)", () => {
  afterEach(() => setLang("en"));

  it("keeps 100% key and placeholder parity across all five languages with plain everyday wording", () => {
    const enKeys = Object.keys(DESK_COPY.en).sort() as DeskKey[];
    expect(enKeys.length).toBeGreaterThan(15);

    for (const loc of LOCALES) {
      const table = DESK_COPY[loc];
      expect(Object.keys(table).sort(), loc).toEqual(enKeys);
      for (const key of enKeys) {
        const val = table[key];
        expect(val.trim().length, `${loc}.${key}`).toBeGreaterThan(0);
        expect(placeholdersOf(val), `${loc}.${key}`).toEqual(placeholdersOf(DESK_COPY.en[key]));
        expect(val, `${loc}.${key} no Buddy`).not.toMatch(/\bBuddy\b/i);
        expect(val, `${loc}.${key} no em-dash`).not.toContain("\u2014");
        if (loc === "en") {
          const onScreen = val.replace(PLACEHOLDER_RE, "");
          expect(onScreen, `en.${key} plain everyday vocabulary`).not.toMatch(RETIRED_EN);
        }
        if (loc === "th") {
          expect(val, `th.${key} no Thai polite particles`).not.toMatch(POLITE_PARTICLES);
          expect(val, `th.${key} uses แชต`).not.toContain("แชท");
        }
      }
    }

    setLang("th");
    expect(deskText("desk.page.backToNow")).toBe("กลับไปตอนนี้");
    setLang("en");
    expect(deskText("desk.page.backToNow")).toBe("Back to now");
  });
});

describe("deskAutoOpen state rules and sign-out reset (384a rule 1)", () => {
  afterEach(() => resetDeskAutoOpen());

  it("allows auto-open once per workspace/job, stays closed after dismiss, avoids dangling markers, and clears on forgetShop", async () => {
    expect(shouldAutoOpenDesk("shop-a", "job-1")).toBe(true);
    markDeskAutoOpened("shop-a", "job-1", true);
    expect(shouldAutoOpenDesk("shop-a", "job-1")).toBe(false);
    expect(isDeskAutoOpenPending("shop-a", "job-1")).toBe(true);
    clearDeskAutoOpenPending("shop-a", "job-1");
    expect(isDeskAutoOpenPending("shop-a", "job-1")).toBe(false);
    expect(isDeskDismissed("shop-a", "job-1")).toBe(false);

    // Passing didOpen = false records opened state without leaving a dangling pending focus marker.
    markDeskAutoOpened("shop-b", "job-1", false);
    expect(shouldAutoOpenDesk("shop-b", "job-1")).toBe(false);
    expect(isDeskAutoOpenPending("shop-b", "job-1")).toBe(false);

    markDeskDismissed("shop-a", "job-1");
    expect(isDeskDismissed("shop-a", "job-1")).toBe(true);
    expect(shouldAutoOpenDesk("shop-a", "job-1")).toBe(false);

    // markDeskAutoOpened never downgrades a dismissal.
    markDeskAutoOpened("shop-a", "job-1", false);
    expect(isDeskDismissed("shop-a", "job-1")).toBe(true);

    // Sign-out / account switch via forgetShop clears all workspace state and pending focus markers.
    markDeskAutoOpened("shop-c", "job-2", true);
    expect(isDeskAutoOpenPending("shop-c", "job-2")).toBe(true);
    await forgetShop();
    expect(isDeskDismissed("shop-a", "job-1")).toBe(false);
    expect(shouldAutoOpenDesk("shop-a", "job-1")).toBe(true);
    expect(shouldAutoOpenDesk("shop-b", "job-1")).toBe(true);
    expect(isDeskAutoOpenPending("shop-c", "job-2")).toBe(false);
  });
});

describe("deskState, secret masking, and JobView invariants (384a + 384d)", () => {
  const noop = () => {};

  afterEach(() => {
    setLang("en");
    vi.restoreAllMocks();
  });

  it("keeps DESK_MANY_ENABLED strictly false until 385d", () => {
    expect(DESK_MANY_ENABLED).toBe(false);
    expect(isDeskManyEnabled()).toBe(false);
    expect(isDeskManyEnabled(false)).toBe(false);
  });

  it("masks secrets across deskPageInHand, deskHeadline, and deskDoneTitle (defense-in-depth)", () => {
    const fakeSecret = ["sk", "proj", "1234567890abcdefghijklmnop1234567890"].join("-");
    const leakyJob = makeJob({
      title: `Sync with ${fakeSecret}`,
      summary: `Found token ${fakeSecret} in notes`,
      goal: `Use ${fakeSecret}`,
      trace: [
        {
          tool: "messages.read",
          found: `Saw ${fakeSecret}`,
          ms: 200,
          costSatang: 0,
          tokens: null,
          result: "running",
          saw: `Header Authorization: Bearer ${fakeSecret}`,
        },
      ],
    });

    const page = deskPageInHand(leakyJob, "Nam", null);
    const headline = deskHeadline(leakyJob, dedupeKnownSteps(canvasSteps(leakyJob)), "Nam", page);
    const doneTitle = deskDoneTitle({ title: leakyJob.title, stage: "checked" });

    expect(page.content).not.toContain(fakeSecret);
    expect(headline.text ?? "").not.toContain(fakeSecret);
    expect(doneTitle ?? "").not.toContain(fakeSecret);
  });

  it("shows one known step as strictly one step row, omits raw tool IDs from DeskPage, and never duplicates step/summary text", () => {
    const oneStepJob = makeJob({
      summary: "",
      trace: [
        {
          tool: "email.send × 3",
          found: "Checked waiting messages",
          ms: 400,
          costSatang: 0,
          tokens: null,
          result: "running",
        },
      ],
    });

    const html = renderToStaticMarkup(
      <JobView
        load={{ kind: "ready", value: oneStepJob }}
        kind="job"
        onKind={noop}
        who="Nam"
        nowMs={NOW}
        onClose={noop}
        onNeeds={noop}
        onPauseAll={noop}
        openStep={null}
        onStep={noop}
        allSteps={false}
        onAllSteps={noop}
        hood={false}
        onHood={noop}
        panel={null}
        onPanel={noop}
        wrong={WRONG_START}
        onWrong={noop}
        onTell={noop}
        onRemember={noop}
        replay={REPLAY_START}
        onReplay={noop}
        onOpenReplay={noop}
        onAsk={async () => true}
        onCopy={noop}
        copy="idle"
        onCopyDraft={noop}
        copyDraft="idle"
      />,
    );

    expect(html.split('data-testid="canvas-step"').length - 1).toBe(1);
    expect(html).toContain('data-testid="desk-page"');
    // Raw developer tool string stays out of the user-facing DeskPage card.
    expect(html).not.toContain("email.send × 3");
    // Single step already holds the exact finding line, so no duplicated headline row is added.
    expect(html).not.toContain('data-testid="desk-headline"');

    // Consecutive duplicate reports from a runtime collapse into one step row, and deduped lookback uses visible step number.
    const dupJob = makeJob({
      trace: [
        { tool: "worker.run", found: "Checked waiting messages", ms: 400, costSatang: 0, tokens: null, result: "pass" },
        { tool: "worker.run", found: "Checked waiting messages", ms: 400, costSatang: 0, tokens: null, result: "pass" },
        { tool: "worker.run", found: "Prepared draft", ms: 300, costSatang: 0, tokens: null, result: "pass", saw: "Draft text" },
      ],
    });
    const deduped = dedupeKnownSteps(canvasSteps(dupJob));
    expect(deduped).toHaveLength(2);
    const lookback = deskPageInHand(dupJob, "Nam", deduped[1].rawIndex, 2);
    expect(lookback.heading).toBe("Looking back at step 2");
  });

  it("renders Page in hand, distinct colleague headline, lookback with Back to now, and single truthful stopped line", () => {
    const working = makeJob();
    const liveHtml = renderToStaticMarkup(
      <JobView
        load={{ kind: "ready", value: working }}
        kind="job"
        onKind={noop}
        who="Nam"
        nowMs={NOW}
        onClose={noop}
        onNeeds={noop}
        onPauseAll={noop}
        openStep={null}
        onStep={noop}
        allSteps={false}
        onAllSteps={noop}
        hood={false}
        onHood={noop}
        panel={null}
        onPanel={noop}
        wrong={WRONG_START}
        onWrong={noop}
        onTell={noop}
        onRemember={noop}
        replay={REPLAY_START}
        onReplay={noop}
        onOpenReplay={noop}
        onAsk={async () => true}
        onCopy={noop}
        copy="idle"
        onCopyDraft={noop}
        copyDraft="idle"
      />,
    );
    expect(liveHtml).toContain('data-testid="desk-page"');
    expect(liveHtml).toContain('data-mode="live"');
    expect(liveHtml).toContain('data-busy="true"');
    expect(liveHtml).toContain("Order #402 ships tomorrow morning with tracking.");
    expect(liveHtml).toContain('data-testid="desk-headline"');
    expect(liveHtml).toContain("Working on waiting customer questions.");
    // Summary already appears as the colleague headline, so it is not duplicated below the steps.
    expect(liveHtml).not.toContain('data-testid="job-summary"');
    expect(liveHtml.split('data-testid="canvas-step"').length - 1).toBe(2);

    // Stopped job with unsent: true says "Stopped. Nothing was sent" ONCE (not repeated in DeskPage heading) and never looks busy.
    const stoppedUnsent = makeJob({ stage: "cancelled", unsent: true });
    const stoppedPage = deskPageInHand(stoppedUnsent, "Nam", null);
    const hUnsent = deskHeadline(stoppedUnsent, dedupeKnownSteps(canvasSteps(stoppedUnsent)), "Nam", stoppedPage);
    expect(stoppedPage.heading).toBe("Last page in hand");
    expect(hUnsent.text).toBe("Stopped. Nothing was sent");
    expect(hUnsent.stopped).toBe(true);
    const stoppedHtml = renderToStaticMarkup(
      <JobView
        load={{ kind: "ready", value: stoppedUnsent }}
        kind="job"
        onKind={noop}
        who="Nam"
        nowMs={NOW}
        onClose={noop}
        onNeeds={noop}
        onPauseAll={noop}
        openStep={null}
        onStep={noop}
        allSteps={false}
        onAllSteps={noop}
        hood={false}
        onHood={noop}
        panel={null}
        onPanel={noop}
        wrong={WRONG_START}
        onWrong={noop}
        onTell={noop}
        onRemember={noop}
        replay={REPLAY_START}
        onReplay={noop}
        onOpenReplay={noop}
        onAsk={async () => true}
        onCopy={noop}
        copy="idle"
        onCopyDraft={noop}
        copyDraft="idle"
      />,
    );
    expect(stoppedHtml).toContain('data-busy="false"');
    expect(stoppedHtml.split("Stopped. Nothing was sent").length - 1).toBe(1);
    expect(stoppedHtml).not.toContain("dk-live-dot");

    // Stopped job without unsent certainty says "Stopped" only.
    const stoppedUncertain = makeJob({ stage: "cancelled", unsent: undefined });
    expect(deskHeadline(stoppedUncertain, dedupeKnownSteps(canvasSteps(stoppedUncertain)), "Nam").text).toBe("Stopped");
  });

  it("uses true words for messages typed while a member works and never fabricates read receipts on live service (384d)", () => {
    // Live service when askTo is the same member
    expect(deskTypedNotice({ working: true, liveService: true, who: "Nam", phase: "idle" })).toBe("Nam reads new messages after this job.");
    expect(deskTypedNotice({ working: true, liveService: true, who: "Nam", phase: "queued" })).toBe("Nam will read this after this job.");
    // Live service never claims "{who} has read this." even if phase were "read"
    expect(deskTypedNotice({ working: false, liveService: true, who: "Nam", phase: "read" })).toBeNull();
    // Live service when askTo routes to Manut (separate thread) attributes recipient accurately
    expect(deskTypedNotice({ working: true, liveService: true, who: "Nam", askWho: "Manut", phase: "idle" })).toBe(
      "New notes go to Manut in a new chat. Nam finishes this job first.",
    );
    expect(deskTypedNotice({ working: true, liveService: true, who: "Nam", askWho: "Manut", phase: "queued" })).toBe(
      "Sent to Manut in a new chat. Nam finishes this job first.",
    );

    // Practice mode: empty composer says "reads new messages next", after send says "will read this next", completed says "has read this".
    expect(deskTypedNotice({ working: true, liveService: false, who: "Nam", phase: "idle" })).toBe("Nam reads new messages next.");
    expect(deskTypedNotice({ working: true, liveService: false, who: "Nam", phase: "queued" })).toBe("Nam will read this next.");
    expect(deskTypedNotice({ working: false, liveService: false, who: "Nam", phase: "read" })).toBe("Nam has read this.");

    expect(chatWorkingNotice({ who: "Nam", liveService: true })).toBe("Nam is working. Anything you type now is read after this job.");
    expect(chatWorkingNotice({ who: "Nam", liveService: false })).toBe("Nam is working. Anything you type now will be read next.");
  });
});

describe("mounted auto-open focus preservation, lookback clearing, Stop-never-reads, and question cards (384a + 384d)", () => {
  let host: HTMLDivElement;
  let root: Root;
  let listedJobs: JobRow[] = [];
  let jobById: Record<string, Job> = {};

  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });

  beforeEach(() => {
    setLang("en");
    resetDeskAutoOpen();
    resetStopQueue();
    listedJobs = [];
    jobById = { [JOB_ID]: makeJob() };
    const store = getStore();
    store.dispatch({ type: "conn", status: "open" });
    store.dispatch({ type: "bots", bots: TEAM });
    store.dispatch({ type: "shops", current: "shop-a", list: [{ id: "shop-a", name: "Studio", owner: "Fon", role: "owner" }], left: [] });
    store.dispatch({ type: "select", bot: "buddy" });
    store.dispatch({ type: "ui.thread", bot: "buddy", thread: "cht-desk" });
    vi.spyOn(store.actions, "missionJobs").mockImplementation(async () => ({ jobs: listedJobs }));
    vi.spyOn(store.actions, "missionJob").mockImplementation(async (id) => jobById[id] ?? makeJob({ id }));
    host = document.createElement("div");
    host.className = "stage on";
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    const store = getStore();
    store.actions.closeCanvas();
    store.dispatch({ type: "ui.page", page: "home" });
    store.dispatch({ type: "chat.forget", bot: CHAT });
    store.dispatch({ type: "bots", bots: [] });
    store.dispatch({ type: "shops", current: null, list: [], left: [] });
    resetDeskAutoOpen();
    resetStopQueue();
    vi.restoreAllMocks();
  });

  it("preserves chat composer focus on initial auto-open AND auto-open over an already-mounted canvas, while manual Watch focuses the canvas", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    const store = getStore();
    const fakeComposer = document.createElement("textarea");
    fakeComposer.setAttribute("data-testid", "chat-composer-focus-probe");
    document.body.append(fakeComposer);

    try {
      store.dispatch({
        type: "chat.opened",
        bot: CHAT,
        now: NOW,
        res: { session_id: "cht-desk", running: false, model: "m", provider: "p", reasoning: "", messages: [{ id: "m1", role: "user", text: "Hello", ts: S - 10 }] },
      });

      act(() =>
        root.render(
          <>
            <Timeline bot={MANUT_CHAT} />
            <CanvasHost />
          </>,
        ),
      );
      await settle();
      fakeComposer.focus();
      expect(document.activeElement).toBe(fakeComposer);

      // Fresh work starts -> desk auto-opens once WITHOUT stealing focus from the chat composer.
      listedJobs = [{ id: JOB_ID, title: "Replies about delivery dates", bot: "nam", stage: "working", at: S }];
      act(() => {
        store.dispatch({ type: "local.user", bot: CHAT, id: "local-1", text: "Reply to Ploy", now: NOW });
        store.dispatch({
          type: "send.ok",
          bot: CHAT,
          id: "local-1",
          now: NOW,
          given: {
            line: { id: "cht-desk/m2", role: "assistant", text: "", ts: S, job: { id: JOB_ID, draft: false }, given: { kind: "reply", member: "nam" } },
          },
        });
      });
      await settle();

      expect(store.getState().ui.canvas).toEqual({ kind: "job", job: JOB_ID });
      expect(document.activeElement).toBe(fakeComposer);

      // A second fresh job auto-opens while the canvas is ALREADY mounted -> focus STILL stays in the chat composer.
      const JOB_2 = "desk-job-2";
      jobById[JOB_2] = makeJob({ id: JOB_2, title: "Draft post", bot: "pim" });
      listedJobs = [
        ...listedJobs,
        { id: JOB_2, title: "Draft post", bot: "pim", stage: "working", at: S + 1 },
      ];
      act(() => {
        store.dispatch({ type: "local.user", bot: CHAT, id: "local-2", text: "Write post", now: NOW + 1000 });
        store.dispatch({
          type: "send.ok",
          bot: CHAT,
          id: "local-2",
          now: NOW + 1000,
          given: {
            line: { id: "cht-desk/m3", role: "assistant", text: "", ts: S + 1, job: { id: JOB_2, draft: false }, given: { kind: "post", member: "pim" } },
          },
        });
      });
      await settle();

      expect(store.getState().ui.canvas).toEqual({ kind: "job", job: JOB_2 });
      expect(document.activeElement).toBe(fakeComposer);

      // Closing the desk keeps it closed across polls; manual Watch click DOES move focus into the canvas.
      act(() => q("canvas-close")!.click());
      await settle();
      expect(store.getState().ui.canvas).toBeNull();
      expect(isDeskDismissed("shop-a", JOB_2)).toBe(true);

      act(() => store.dispatch({ type: "bots", bots: [...TEAM] }));
      await settle();
      expect(store.getState().ui.canvas).toBeNull();

      // Click Watch on the first line -> manual open moves focus into the canvas pane.
      const watchBtn = host.querySelector<HTMLElement>('[data-job="desk-job-1"] [data-testid="given-way"]')!;
      act(() => watchBtn.click());
      await settle();
      expect(store.getState().ui.canvas).toEqual({ kind: "job", job: JOB_ID });
      expect(q("canvas")?.contains(document.activeElement)).toBe(true);

      // Close, then finish both jobs -> compact one-line summary stays in chat and chat working notice clears.
      act(() => q("canvas-close")!.click());
      await settle();
      listedJobs = [
        { id: JOB_ID, title: "Replies about delivery dates", bot: "nam", stage: "checked", at: S + 25, tookSeconds: 25 },
        { id: JOB_2, title: "Draft post", bot: "pim", stage: "checked", at: S + 26, tookSeconds: 20 },
      ];
      act(() => store.dispatch({ type: "bots", bots: [...TEAM] }));
      await settle();

      expect(host.querySelector<HTMLElement>('[data-job="desk-job-1"]')?.dataset.ended).toBe("true");
      expect(q("given-done-title")?.textContent).toBe("Replies about delivery dates");
      expect(q("given-time")?.textContent).toBe("Took 25 seconds");
      expect(q("chat-working-notice")).toBeNull();
    } finally {
      fakeComposer.remove();
    }
  });

  it("skips auto-open while switching workspaces and never lets a later dismissed fresh job shadow an earlier unopened fresh job", async () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    const store = getStore();
    const JOB_A = "fresh-a";
    const JOB_B = "fresh-b";
    markDeskDismissed("shop-a", JOB_B);

    listedJobs = [
      { id: JOB_A, title: "First job", bot: "nam", stage: "working", at: S },
      { id: JOB_B, title: "Second dismissed job", bot: "pim", stage: "working", at: S + 1 },
    ];
    store.dispatch({
      type: "chat.opened",
      bot: CHAT,
      now: NOW,
      res: { session_id: "cht-desk", running: false, model: "m", provider: "p", reasoning: "", messages: [] },
    });
    // Start switching workspace before adding fresh jobs -> must NOT auto-open mid-switch.
    store.dispatch({ type: "shops.switching", to: "shop-b" });
    act(() => {
      store.dispatch({ type: "local.user", bot: CHAT, id: "u-a", text: "First", now: NOW });
      store.dispatch({
        type: "send.ok",
        bot: CHAT,
        id: "u-a",
        now: NOW,
        given: { line: { id: "cht-desk/ga", role: "assistant", text: "", ts: S, job: { id: JOB_A, draft: false }, given: { kind: "reply", member: "nam" } } },
      });
      store.dispatch({ type: "local.user", bot: CHAT, id: "u-b", text: "Second", now: NOW + 1000 });
      store.dispatch({
        type: "send.ok",
        bot: CHAT,
        id: "u-b",
        now: NOW + 1000,
        given: { line: { id: "cht-desk/gb", role: "assistant", text: "", ts: S + 1, job: { id: JOB_B, draft: false }, given: { kind: "post", member: "pim" } } },
      });
    });

    act(() => root.render(<Timeline bot={MANUT_CHAT} />));
    await settle();
    expect(store.getState().ui.canvas).toBeNull();

    // Once switching completes, JOB_A (unopened) auto-opens even though JOB_B (later, dismissed) follows it.
    act(() => store.dispatch({ type: "shops.switching", to: null }));
    await settle();
    expect(store.getState().ui.canvas).toEqual({ kind: "job", job: JOB_A });
  });

  it("clears lookbackStep on non-done step click, aligns approved stage, and never claims read on Stop/failed/paused or live service after queuing a note", async () => {
    const store = getStore();
    let currentJob = makeJob({ stage: "working" });
    vi.spyOn(store.actions, "missionJob").mockImplementation(async () => currentJob);
    vi.spyOn(store.actions, "missionStop").mockImplementation(async (job) => {
      currentJob = makeJob({ id: job, stage: "cancelled", unsent: true });
      return { job, already: false };
    });
    vi.spyOn(store.actions, "newThreadWith").mockResolvedValue({ thread: "t-ask-1", refused: null });
    store.dispatch({ type: "error", message: null });

    const setTextareaValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    const submitDeskNote = async (text: string) => {
      const box = host.querySelector<HTMLTextAreaElement>('[data-testid="job-ask-box"] textarea')!;
      act(() => {
        setTextareaValue.call(box, text);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      await settle();
    };

    const mountJob = async (job: Job) => {
      currentJob = job;
      act(() => root.render(null));
      await settle();
      act(() => root.render(<JobCanvas canvas={{ kind: "job", job: job.id }} />));
      await settle();
    };

    vi.useFakeTimers();
    try {
      await mountJob(makeJob({ stage: "working" }));

      // Click finished step 0 -> lookback opens; then click active step 1 -> lookback clears cleanly.
      const stepButtons = host.querySelectorAll<HTMLButtonElement>('[data-testid="canvas-step"] button');
      expect(stepButtons).toHaveLength(2);
      act(() => stepButtons[0].click());
      await settle();
      expect(q("desk-back-to-now")).not.toBeNull();
      expect(q("desk-page")?.dataset.mode).toBe("lookback");

      act(() => stepButtons[1].click());
      await settle();
      expect(q("desk-back-to-now")).toBeNull();
      expect(q("desk-page")?.dataset.mode).toBe("live");

      // Approved stage is treated as working and shows the truthful working notice.
      await mountJob(makeJob({ id: "desk-job-approved", stage: "approved" }));
      expect(q("desk-typed-notice")?.textContent).toBe("Nam reads new messages next.");

      // Queue a real note in Practice, then Stop -> clears notice and NEVER falsely claims "Nam has read this."
      await mountJob(makeJob({ id: "desk-job-stop", stage: "working" }));
      expect(q("desk-typed-notice")?.textContent).toBe("Nam reads new messages next.");
      await submitDeskNote("Please mention Tuesday delivery");
      expect(q("desk-typed-notice")?.textContent).toBe("Nam will read this next.");
      act(() => q("job-stop")!.click());
      await settle();
      expect(q("desk-typed-notice")).toBeNull();
      expect(host.textContent).not.toContain("has read this");

      // Queue a real note, then transition to failed and paused -> NEVER claims read.
      for (const nonCompletedStage of ["failed", "paused"] as const) {
        const jobId = `desk-job-${nonCompletedStage}`;
        await mountJob(makeJob({ id: jobId, stage: "working" }));
        await submitDeskNote(`Check ${nonCompletedStage}`);
        expect(q("desk-typed-notice")?.textContent).toBe("Nam will read this next.");
        currentJob = makeJob({ id: jobId, stage: nonCompletedStage });
        await act(async () => {
          vi.advanceTimersByTime(5_000);
        });
        await settle();
        expect(q("desk-typed-notice")).toBeNull();
        expect(host.textContent).not.toContain("has read this");
      }

      // Queue a real note in Practice, then complete (`sent`) -> advances cleanly to "Nam has read this."
      await mountJob(makeJob({ id: "desk-job-sent", stage: "working" }));
      await submitDeskNote("Use warm tone");
      expect(q("desk-typed-notice")?.textContent).toBe("Nam will read this next.");
      currentJob = makeJob({ id: "desk-job-sent", stage: "sent" });
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await settle();
      expect(q("desk-typed-notice")?.textContent).toBe("Nam has read this.");

      // Connected / live service (`http`) with `askTo: "buddy"` -> attributes Manut accurately and NEVER claims read on completion.
      vi.spyOn(runtime, "runtimeKind").mockReturnValue("http");
      await mountJob(makeJob({ id: "desk-job-live", stage: "working", askTo: "buddy" }));
      expect(q("desk-typed-notice")?.textContent).toBe("New notes go to Manut in a new chat. Nam finishes this job first.");
      await submitDeskNote("Add invoice reference");
      expect(q("desk-typed-notice")?.textContent).toBe("Sent to Manut in a new chat. Nam finishes this job first.");
      currentJob = makeJob({ id: "desk-job-live", stage: "sent", askTo: "buddy" });
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await settle();
      expect(q("desk-typed-notice")).toBeNull();
      expect(host.textContent).not.toContain("has read this");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows live-service truthful notice in chat while a member works on http runtime (384d)", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("http");
    listedJobs = [{ id: JOB_ID, title: "Replies about delivery dates", bot: "nam", stage: "working", at: S }];
    getStore().dispatch({
      type: "chat.opened",
      bot: CHAT,
      now: NOW,
      res: {
        session_id: "cht-desk",
        running: false,
        model: "m",
        provider: "p",
        reasoning: "",
        messages: [
          { id: "m1", role: "user", text: "Reply to Ploy", ts: S - 10 },
          { id: "m2", role: "assistant", text: "", ts: S - 5, job: { id: JOB_ID, draft: false }, given: { kind: "reply", member: "nam" } },
        ],
      },
    });
    act(() => root.render(<Timeline bot={MANUT_CHAT} />));
    await settle();

    expect(q("chat-working-notice")?.textContent).toBe("Nam is working. Anything you type now is read after this job.");
  });

  it("renders pressable question choices with own-words Other and explicit non-approval boundary (384d)", async () => {
    const store = getStore();
    const clarifySpy = vi.spyOn(store.actions, "respondClarify").mockResolvedValue();
    const approvalSpy = vi.spyOn(store.actions, "respondApproval");
    const clarifyItem: ClarifyItem = {
      kind: "clarify",
      id: "clar-1",
      request_id: "req-clar-1",
      question: "Which delivery option should Nam mention?",
      choices: ["Same-day courier", "Next-day standard"],
      ts: S,
    };
    store.dispatch({
      type: "chat.opened",
      bot: CHAT,
      now: NOW,
      res: { session_id: "cht-desk", running: false, model: "m", provider: "p", reasoning: "", messages: [] },
    });
    store.dispatch({
      type: "event",
      now: NOW,
      ev: {
        event: "clarify.request",
        bot: CHAT,
        request_id: clarifyItem.request_id,
        question: clarifyItem.question,
        choices: clarifyItem.choices,
      },
    });
    const liveItem = store.getState().chats[CHAT].items.find((i): i is ClarifyItem => i.kind === "clarify")!;

    act(() => root.render(<Cards bot={CHAT} item={liveItem} />));
    await settle();

    // Non-approval boundary explicitly covers sending, posting, paying, and deleting.
    expect(q("card-question-boundary")?.textContent).toContain("Anything sent, posted, paid, or deleted still asks on a card first.");

    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".iv-chip")];
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Same-day courier"),
      expect.stringContaining("Next-day standard"),
      expect.stringContaining("Other"),
    ]);

    act(() => buttons[0].click());
    await settle();
    expect(clarifySpy).toHaveBeenCalledTimes(1);
    expect(approvalSpy).not.toHaveBeenCalled();
  });
});
