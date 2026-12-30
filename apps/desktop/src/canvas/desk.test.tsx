// @vitest-environment jsdom
// Member's desk and around-the-desk tests (items 384a and 384d):
// - Five-locale copy parity and wording hygiene (deskCopy.ts)
// - Auto-open once when work starts, stay closed once dismissed (deskAutoOpen.ts + Timeline + CanvasHost)
// - Page in hand, colleague headline, finished-step lookback + Back to now, and one known step = one step row
// - True stopped state ("Stopped. Nothing was sent" only when unsent, never busy)
// - Completed one-line chat summary that reopens the desk
// - DESK_MANY_ENABLED stays strictly false
// - Around the desk (384d): questions to press with own words + non-approval boundary, draft results beside chat,
//   and truthful live-service vs Practice copy for messages typed while a member works
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Cards from "../chat/cards/Cards.slot";
import { Timeline } from "../chat/parts/Timeline";
import { setLang, type Lang } from "../i18n";
import type { Bot, ChatOpenResult } from "../lib/protocol";
import { REPLAY_START, WRONG_START } from "../pages/jobActions";
import * as runtime from "../runtime";
import type { Job, JobRow } from "../runtime/mission";
import { getStore, type ClarifyItem } from "../state/store";
import { CanvasHost } from "./CanvasHost";
import { DESK_MANY_ENABLED, isDeskManyEnabled } from "./DeskMany";
import { JobView } from "./JobCanvas";
import { isDeskDismissed, markDeskAutoOpened, markDeskDismissed, resetDeskAutoOpen, shouldAutoOpenDesk } from "./deskAutoOpen";
import { DESK_COPY, deskText, type DeskKey } from "./deskCopy";
import { chatWorkingNotice, dedupeKnownSteps, deskHeadline, deskPageInHand, deskTypedNotice } from "./deskState";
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

describe("deskAutoOpen state rules (384a rule 1)", () => {
  afterEach(() => resetDeskAutoOpen());

  it("allows auto-open once per workspace/job and stays closed after dismiss", () => {
    expect(shouldAutoOpenDesk("shop-a", "job-1")).toBe(true);
    markDeskAutoOpened("shop-a", "job-1");
    expect(shouldAutoOpenDesk("shop-a", "job-1")).toBe(false);
    expect(isDeskDismissed("shop-a", "job-1")).toBe(false);

    // Another workspace with the same job id is isolated.
    expect(shouldAutoOpenDesk("shop-b", "job-1")).toBe(true);

    markDeskDismissed("shop-a", "job-1");
    expect(isDeskDismissed("shop-a", "job-1")).toBe(true);
    expect(shouldAutoOpenDesk("shop-a", "job-1")).toBe(false);

    // markDeskAutoOpened never downgrades a dismissal.
    markDeskAutoOpened("shop-a", "job-1");
    expect(isDeskDismissed("shop-a", "job-1")).toBe(true);

    resetDeskAutoOpen("shop-a");
    expect(shouldAutoOpenDesk("shop-a", "job-1")).toBe(true);
    expect(shouldAutoOpenDesk("shop-b", "job-1")).toBe(true);
  });
});

describe("deskState and JobView invariants (384a + 384d)", () => {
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

  it("shows one known step as strictly one step row and avoids repeating duplicate step rows", () => {
    const oneStepJob = makeJob({
      trace: [
        {
          tool: "worker.run",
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
    // Single step already holds the exact finding line, so no duplicated headline row is added.
    expect(html).not.toContain('data-testid="desk-headline"');

    // Consecutive duplicate reports from a runtime collapse into one step row.
    const dupJob = makeJob({
      trace: [
        { tool: "worker.run", found: "Checked waiting messages", ms: 400, costSatang: 0, tokens: null, result: "running" },
        { tool: "worker.run", found: "Checked waiting messages", ms: 400, costSatang: 0, tokens: null, result: "running" },
      ],
    });
    expect(dedupeKnownSteps(canvasSteps(dupJob))).toHaveLength(1);
  });

  it("renders Page in hand, colleague headline, lookback with Back to now, and truthful stopped state", () => {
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
    expect(liveHtml).toContain("Writing reply for Ploy");
    expect(liveHtml.split('data-testid="canvas-step"').length - 1).toBe(2);

    // Lookback on step 0 shows that step's snapshot and offers "Back to now".
    const lookback = deskPageInHand(working, "Nam", 0);
    expect(lookback.mode).toBe("lookback");
    expect(lookback.busy).toBe(false);
    expect(lookback.content).toBe("Customer Ploy asked when order #402 ships.");
    const lookbackHtml = renderToStaticMarkup(
      <JobView
        load={{ kind: "ready", value: working }}
        kind="job"
        onKind={noop}
        who="Nam"
        nowMs={NOW}
        onClose={noop}
        onNeeds={noop}
        onPauseAll={noop}
        openStep={0}
        onStep={noop}
        lookbackStep={0}
        onLookbackStep={noop}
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
    expect(lookbackHtml).toContain('data-testid="desk-back-to-now"');
    expect(lookbackHtml).toContain("Back to now");
    expect(lookbackHtml).toContain("Customer Ploy asked when order #402 ships.");

    // Stopped job with unsent: true says "Stopped. Nothing was sent" and never looks busy.
    const stoppedUnsent = makeJob({ stage: "cancelled", unsent: true });
    const hUnsent = deskHeadline(stoppedUnsent, dedupeKnownSteps(canvasSteps(stoppedUnsent)), "Nam");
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
    expect(stoppedHtml).toContain("Stopped. Nothing was sent");
    expect(stoppedHtml).not.toContain("dk-live-dot");

    // Stopped job without unsent certainty says "Stopped" only.
    const stoppedUncertain = makeJob({ stage: "cancelled", unsent: undefined });
    expect(deskHeadline(stoppedUncertain, dedupeKnownSteps(canvasSteps(stoppedUncertain)), "Nam").text).toBe("Stopped");
  });

  it("uses true words for messages typed while a member works on live service vs Practice (384d)", () => {
    expect(deskTypedNotice({ working: true, liveService: true, who: "Nam", phase: "idle" })).toBe("Nam reads new messages after this job.");
    expect(deskTypedNotice({ working: true, liveService: true, who: "Nam", phase: "queued" })).toBe("Nam will read this after this job.");
    expect(deskTypedNotice({ working: false, liveService: true, who: "Nam", phase: "read" })).toBe("Nam has read this.");
    expect(deskTypedNotice({ working: false, liveService: true, who: "Nam", phase: "idle" })).toBeNull();

    expect(deskTypedNotice({ working: true, liveService: false, who: "Nam", phase: "idle" })).toBe("Nam will read this next.");
    expect(deskTypedNotice({ working: true, liveService: false, who: "Nam", phase: "queued" })).toBe("Nam will read this next.");
    expect(deskTypedNotice({ working: false, liveService: false, who: "Nam", phase: "read" })).toBe("Nam has read this.");

    expect(chatWorkingNotice({ who: "Nam", liveService: true })).toBe("Nam is working. Anything you type now is read after this job.");
    expect(chatWorkingNotice({ who: "Nam", liveService: false })).toBe("Nam is working. Anything you type now will be read next.");
  });
});

describe("mounted auto-open-once, stay-closed, completed chat summary, and question cards (384a + 384d)", () => {
  let host: HTMLDivElement;
  let root: Root;
  let listedJobs: JobRow[] = [];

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
    const store = getStore();
    store.dispatch({ type: "conn", status: "open" });
    store.dispatch({ type: "bots", bots: TEAM });
    store.dispatch({ type: "shops", current: "shop-a", list: [{ id: "shop-a", name: "Studio", owner: "Fon", role: "owner" }], left: [] });
    store.dispatch({ type: "select", bot: "buddy" });
    store.dispatch({ type: "ui.thread", thread: "cht-desk" });
    vi.spyOn(store.actions, "missionJobs").mockImplementation(async () => ({ jobs: listedJobs }));
    vi.spyOn(store.actions, "missionJob").mockImplementation(async () => makeJob());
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

  it("auto-opens the desk once when fresh work starts in an active chat, stays closed after close, and folds to one summary line when done", async () => {
    const store = getStore();
    const initialMessages: ChatOpenResult["messages"] = [{ id: "m1", role: "user", text: "Check delivery questions", ts: S - 10 }];
    store.dispatch({
      type: "chat.opened",
      bot: CHAT,
      now: NOW,
      res: { session_id: "cht-desk", running: false, model: "m", provider: "p", reasoning: "", messages: initialMessages },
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
    expect(store.getState().ui.canvas).toBeNull();

    // Fresh work starts from the user's request -> desk opens automatically once.
    listedJobs = [{ id: JOB_ID, title: "Replies about delivery dates", bot: "nam", stage: "working", at: S }];
    act(() => {
      store.dispatch({ type: "local.user", bot: CHAT, id: "local-1", text: "Reply to Ploy", now: NOW });
      store.dispatch({
        type: "send.ok",
        bot: CHAT,
        id: "local-1",
        now: NOW,
        given: {
          line: {
            id: "cht-desk/m2",
            role: "assistant",
            text: "",
            ts: S,
            job: { id: JOB_ID, draft: false },
            given: { kind: "reply", member: "nam" },
          },
        },
      });
    });
    await settle();

    expect(store.getState().ui.canvas).toEqual({ kind: "job", job: JOB_ID });
    expect(q("canvas")).not.toBeNull();
    expect(q("desk-page")).not.toBeNull();
    expect(q("chat-working-notice")).not.toBeNull();

    // User closes the desk -> stays closed even when bots/jobs update.
    act(() => q("canvas-close")!.click());
    await settle();
    expect(store.getState().ui.canvas).toBeNull();
    expect(isDeskDismissed("shop-a", JOB_ID)).toBe(true);

    act(() => store.dispatch({ type: "bots", bots: [...TEAM] }));
    await settle();
    expect(store.getState().ui.canvas).toBeNull();

    // Explicit Watch press reopens the desk.
    act(() => q("given-way")!.click());
    await settle();
    expect(store.getState().ui.canvas).toEqual({ kind: "job", job: JOB_ID });

    // Close again, then complete the job -> compact one-line summary stays in chat with title + took time, and reopens desk.
    act(() => q("canvas-close")!.click());
    await settle();
    listedJobs = [{ id: JOB_ID, title: "Replies about delivery dates", bot: "nam", stage: "checked", at: S + 25, tookSeconds: 25 }];
    act(() => store.dispatch({ type: "bots", bots: [...TEAM] }));
    await settle();

    expect(q("given-line")?.dataset.ended).toBe("true");
    expect(q("given-done-title")?.textContent).toBe("Replies about delivery dates");
    expect(q("given-time")?.textContent).toBe("Took 25 seconds");
    expect(q("chat-working-notice")).toBeNull();

    act(() => q("given-way")!.click());
    await settle();
    expect(store.getState().ui.canvas).toEqual({ kind: "job", job: JOB_ID });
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
    const approvalSpy = vi.spyOn(store.actions, "respondApproval").mockResolvedValue();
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

    // Non-approval boundary is shown clearly on the question card.
    expect(q("card-question-boundary")?.textContent).toContain("Anything sent, posted, or paid still asks on a card first.");

    // Choices and "Other…" for one's own words are both present.
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".iv-chip")];
    expect(buttons.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Same-day courier"),
      expect.stringContaining("Next-day standard"),
      expect.stringContaining("Other"),
    ]);

    // Clicking a choice settles only clarify, never approval.
    act(() => buttons[0].click());
    await settle();
    expect(clarifySpy).toHaveBeenCalledTimes(1);
    expect(approvalSpy).not.toHaveBeenCalled();
  });
});
