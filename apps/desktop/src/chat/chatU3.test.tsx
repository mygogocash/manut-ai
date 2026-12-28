// @vitest-environment jsdom
// U3 Chat & Desk tests: additive CSS cascade order, corner/hover/colour hygiene, 5-locale copy parity,
// discrepancy rules (#1342 ManutSuggestion card and #1336 overlapping faces), single-member desk (DeskOne / DeskBack),
// and the default-OFF feature switch for multi-member DeskMany until item 385d.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasHost } from "../canvas/CanvasHost";
import { DESK_MANY_ENABLED, DeskMany, isDeskManyEnabled } from "../canvas/DeskMany";
import { JobView } from "../canvas/JobCanvas";
import { setLang, type Lang } from "../i18n";
import type { Bot, JobSuggestion } from "../lib/protocol";
import { REPLAY_START, WRONG_START } from "../pages/jobActions";
import type { Job } from "../runtime/mission";
import { getStore } from "../state/store";
import { ThreadChat } from "../threads/ThreadChat";
import { TurnEndLine } from "./parts/TurnEndLine";
import { ManutSuggestion, type SuggestionCalls } from "./suggest/ManutSuggestion";
import { U3_COPY, u3Text, type U3Key } from "./u3Copy";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOCALES: readonly Lang[] = ["en", "th", "ja", "ko", "zh"];
const POLITE_PARTICLES = /ครับ|ค่ะ|คะ|นะครับ|นะคะ/;
const PLACEHOLDER_RE = /\{(\w+)\}/g;

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

function placeholdersOf(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).sort();
}

describe("U3 self-contained five-locale copy", () => {
  it("keeps 100% key and placeholder parity across en, th, ja, ko, and zh with clean wording rules", () => {
    const enKeys = Object.keys(U3_COPY.en).sort() as U3Key[];
    expect(enKeys.length).toBeGreaterThan(0);

    for (const loc of LOCALES) {
      const table = U3_COPY[loc];
      expect(Object.keys(table).sort(), loc).toEqual(enKeys);
      for (const key of enKeys) {
        const val = table[key];
        expect(val.trim().length, `${loc}.${key}`).toBeGreaterThan(0);
        expect(placeholdersOf(val), `${loc}.${key}`).toEqual(placeholdersOf(U3_COPY.en[key]));
        expect(val, `${loc}.${key} no Buddy`).not.toMatch(/\bBuddy\b/i);
        expect(val, `${loc}.${key} no em-dash`).not.toContain("\u2014");
        if (loc === "en") {
          expect(val, `${loc}.${key} no shop`).not.toMatch(/\bshop\b/i);
        }
        if (loc === "th") {
          expect(val, `${loc}.${key} no Thai polite particles`).not.toMatch(POLITE_PARTICLES);
          expect(val, `${loc}.${key} uses แชต`).not.toContain("แชท");
        }
      }
    }

    setLang("th");
    expect(u3Text("u3.deskMany.count", { n: 3 })).toBe("3 งานในแชตนี้");
    expect(u3Text("u3.deskMany.openMember", { name: "Ploy" })).toBe("เปิดโต๊ะของ Ploy");
    setLang("en");
    expect(u3Text("u3.deskMany.count", { n: 3 })).toBe("3 tasks in this chat");
  });
});

describe("U3 stylesheet hygiene and deterministic cascade order", () => {
  const U3_SHEETS = ["./chatU3.css", "./suggest/suggest.css", "./given/given.css", "../canvas/canvas.css"];

  it("imports chat.css first and ThreadChat + chatU3.css last in Chat.tsx and ThreadChat.tsx for deterministic CSS cascade", () => {
    const chatImports = [...readRel("./Chat.tsx").matchAll(/^import\s.+;$/gm)].map((m) => m[0]);
    expect(chatImports[0]).toMatch(/["']\.\/chat\.css["'];$/);
    expect(chatImports.at(-2)).toMatch(/ThreadChat["'];$/);
    expect(chatImports.at(-1)).toMatch(/["']\.\/chatU3\.css["'];$/);

    const threadImports = [...readRel("../threads/ThreadChat.tsx").matchAll(/^import\s.+;$/gm)].map((m) => m[0]);
    const threadChatCss = threadImports.findIndex((line) => /["']\.\.\/chat\/chat\.css["'];$/.test(line));
    const threadBaseCss = threadImports.findIndex((line) => /["']\.\/threads\.css["'];$/.test(line));
    expect(threadChatCss).toBeGreaterThanOrEqual(0);
    expect(threadBaseCss).toBeGreaterThanOrEqual(0);
    expect(threadImports.at(-1)).toMatch(/["']\.\.\/chat\/chatU3\.css["'];$/);
    expect(threadChatCss).toBeLessThan(threadImports.length - 1);
    expect(threadBaseCss).toBeLessThan(threadImports.length - 1);
  });

  it("uses no >3px radius fallbacks, no var(--fs-12), no approval yes token, and gates every :hover rule inside @media (hover: hover)", () => {
    for (const rel of U3_SHEETS) {
      const css = readRel(rel).replace(/\/\*[\s\S]*?\*\//g, "");
      expect(css, `${rel} no pixel radius fallback`).not.toMatch(/var\(--rad[^,)]*,\s*(?:[4-9]|\d{2,})px\)/);
      expect(css, `${rel} no --aui-yes`).not.toMatch(/--aui-(?:on-)?yes\b/);
      expect(css, `${rel} no var(--fs-12)`).not.toMatch(/var\(--fs-12\b/);
      // Remove @media (hover: hover) blocks before checking for any stray top-level :hover rule.
      const withoutHoverMedia = css.replace(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\n\}/g, "");
      expect(withoutHoverMedia, `${rel} hover gated`).not.toMatch(/:hover\b/);
    }
  });
});

describe("U3 chat look, discrepancy rules, and desk rendering", () => {
  const noop = () => {};
  const sampleJob: Job = {
    id: "u3-job-1",
    title: "Prepare seasonal post",
    bot: "pim",
    stage: "working",
    at: Date.UTC(2026, 11, 28, 9, 0) / 1000,
    rev: 1,
    goal: "Draft one warm seasonal post for approval.",
    again: null,
    steps: [{ stage: "working", at: Date.UTC(2026, 11, 28, 9, 0) / 1000 }],
    summary: "Working on the seasonal post.",
    recipients: [],
    costSatang: 12,
    tookSeconds: 18,
    trace: [{ tool: "posts.draft", found: "Checked five earlier posts", ms: 400, costSatang: 6, tokens: 120, result: "pass" }],
    plannedSteps: ["Ask before posting"],
    next: [],
  };

  afterEach(() => {
    setLang("en");
    vi.restoreAllMocks();
  });

  it("draws the member face in DeskOne header and marks DeskBack lookback mode when scrubbing", () => {
    const htmlOne = renderToStaticMarkup(
      <JobView
        load={{ kind: "ready", value: sampleJob }}
        kind="job"
        onKind={noop}
        who="Pim"
        nowMs={Date.UTC(2026, 11, 28, 9, 5)}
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
        scrubber={null}
        onScrubber={noop}
        onAsk={async () => true}
        onCopy={noop}
        copy="idle"
        onCopyDraft={noop}
        copyDraft="idle"
      />,
    );
    expect(htmlOne).toContain('data-testid="canvas-face"');
    expect(htmlOne).toContain('data-face="pim"');
    expect(htmlOne).not.toContain('data-scrubbing="true"');

    const htmlBack = renderToStaticMarkup(
      <JobView
        load={{ kind: "ready", value: { ...sampleJob, stage: "checked" } }}
        kind="job"
        onKind={noop}
        who="Pim"
        nowMs={Date.UTC(2026, 11, 28, 9, 5)}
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
        scrubber={0}
        onScrubber={noop}
        onAsk={async () => true}
        onCopy={noop}
        copy="idle"
        onCopyDraft={noop}
        copyDraft="idle"
      />,
    );
    expect(htmlBack).toContain('data-scrubbing="true"');
    expect(htmlBack).toContain('data-testid="canvas-scrubber"');
  });

  it("renders ChatCut failed turn banner with error icon and pill retry button", () => {
    const out = renderToStaticMarkup(
      <TurnEndLine end={{ kind: "failed", allowed: 0, kept: false, why: "Connection dropped." }} member onRetry={noop} />,
    );
    expect(out).toContain('class="turn-failed-ic"');
    expect(out).toContain('class="turn-failed-words"');
    expect(out).toContain('data-testid="turn-retry"');
  });

  it("keeps #1336 overlapping faces in ThreadChat header", () => {
    const bot: Bot = { name: "buddy", display_name: "Manut", description: "", is_default: true, model: "m", provider: "p", status: "online", running: false };
    const html = renderToStaticMarkup(<ThreadChat bot={bot} thread="t-u3" />);
    expect(html).toContain('data-testid="thread-faces"');
    expect(html).toContain('data-testid="thread-back"');
  });
});

describe("DeskMany multi-member split switch (OFF by default until item 385d)", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });

  const BOTS: Bot[] = [
    { name: "buddy", display_name: "Manut", description: "", is_default: true, model: "m", provider: "p", status: "online", running: false },
    { name: "nam", display_name: "Nam", description: "", is_default: false, model: "m", provider: "p", status: "online", running: false },
    { name: "pim", display_name: "Pim", description: "", is_default: false, model: "m", provider: "p", status: "online", running: false },
  ];

  const JOB_A: Job = {
    id: "j-nam",
    title: "Reply to waiting customers",
    bot: "nam",
    stage: "working",
    at: Date.UTC(2026, 11, 28, 9, 0) / 1000,
    goal: "Draft customer replies.",
    again: null,
    steps: [{ stage: "working", at: Date.UTC(2026, 11, 28, 9, 0) / 1000 }],
    summary: "Working on replies.",
    recipients: [],
    costSatang: 5,
    tookSeconds: 10,
    trace: [],
  };

  const JOB_B: Job = {
    id: "j-pim",
    title: "Seasonal post draft",
    bot: "pim",
    stage: "drafted",
    at: Date.UTC(2026, 11, 28, 9, 1) / 1000,
    goal: "Write seasonal post.",
    again: null,
    steps: [{ stage: "drafted", at: Date.UTC(2026, 11, 28, 9, 1) / 1000 }],
    summary: "Draft ready.",
    draft: "Warm seasonal greeting.",
    recipients: [],
    costSatang: 8,
    tookSeconds: 15,
    trace: [],
  };

  beforeEach(() => {
    setLang("en");
    const store = getStore();
    store.dispatch({ type: "conn", status: "open" });
    store.dispatch({ type: "bots", bots: BOTS });
    store.dispatch({
      type: "shops",
      current: "shop-a",
      list: [
        { id: "shop-a", name: "Northlight", owner: "Fon", role: "owner" },
        { id: "shop-b", name: "Riverfront", owner: "Fon", role: "owner" },
      ],
      left: [],
    });
    store.dispatch({ type: "select", bot: "buddy" });
    store.dispatch({
      type: "chat.opened",
      bot: "buddy",
      now: Date.UTC(2026, 11, 28, 9, 2),
      res: {
        session_id: "s-1",
        running: false,
        model: "m",
        provider: "p",
        reasoning: "",
        messages: [
          { id: "m1", role: "user", text: "Prepare seasonal launch", ts: Date.UTC(2026, 11, 28, 9, 0) / 1000 },
          { id: "m2", role: "assistant", text: "Started for Nam", ts: Date.UTC(2026, 11, 28, 9, 0) / 1000 + 1, job: { id: "j-nam", draft: false, who: "Nam" } },
          { id: "m3", role: "assistant", text: "Started for Pim", ts: Date.UTC(2026, 11, 28, 9, 1) / 1000, job: { id: "j-pim", draft: true, who: "Pim" } },
        ],
      },
    });
    store.actions.openCanvas({ kind: "job", job: "j-nam" });
    vi.spyOn(store.actions, "missionJobs").mockResolvedValue({
      jobs: [
        { id: JOB_A.id, title: JOB_A.title, bot: JOB_A.bot, stage: JOB_A.stage, at: JOB_A.at },
        { id: JOB_B.id, title: JOB_B.title, bot: JOB_B.bot, stage: JOB_B.stage, at: JOB_B.at },
      ],
    });
    vi.spyOn(store.actions, "missionJob").mockImplementation(async (jobId) => (jobId === JOB_B.id ? JOB_B : JOB_A));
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
    store.dispatch({ type: "chat.forget", bot: "buddy" });
    store.dispatch({ type: "bots", bots: [] });
    store.dispatch({ type: "shops", current: null, list: [], left: [] });
    vi.restoreAllMocks();
  });

  it("keeps DESK_MANY_ENABLED strictly false by default and renders no DeskMany controls in default CanvasHost", async () => {
    expect(DESK_MANY_ENABLED).toBe(false);
    expect(isDeskManyEnabled()).toBe(false);
    expect(isDeskManyEnabled(false)).toBe(false);
    expect(isDeskManyEnabled(true)).toBe(true);

    act(() => root.render(<CanvasHost />));
    await settle();

    // Standard multi-job tabs still work, while multi-member DeskMany stays strictly off.
    expect(q("canvas-tabs")).not.toBeNull();
    expect(q("desk-many-toggle")).toBeNull();
    expect(q("desk-many")).toBeNull();
  });

  it("renders DeskMany with valid WAI-ARIA tablist siblings, accessible labels, close button, and resets on !showTabs or workspace switch", async () => {
    act(() => root.render(<CanvasHost deskManyEnabled />));
    await settle();

    const tablist = q("canvas-tabs")!;
    const toggle = q("desk-many-toggle")!;
    expect(toggle).not.toBeNull();
    expect(tablist.contains(toggle)).toBe(false);
    expect(tablist.parentElement?.contains(toggle)).toBe(true);
    expect(q("canvas-tab-j-nam")?.getAttribute("aria-controls")).toBe("cv-tabpanel");
    expect(q("desk-many")).toBeNull();

    act(() => toggle.click());
    await settle();

    expect(q("desk-many")).not.toBeNull();
    expect(q("canvas-tab-j-nam")?.getAttribute("aria-controls")).toBeNull();
    expect(q("desk-many-title")?.textContent).toBe("Team working together");
    expect(q("desk-many-count")?.textContent).toBe("2 tasks in this chat");
    const cards = host.querySelectorAll<HTMLElement>('[data-testid="desk-many-card"]');
    expect(cards).toHaveLength(2);
    const namCard = [...cards].find((c) => c.dataset.job === "j-nam")!;
    expect(namCard.getAttribute("aria-label")).toContain("Nam");
    expect(namCard.getAttribute("aria-label")).toContain("Reply to waiting customers");
    expect(namCard.getAttribute("aria-label")).toContain("Working");

    // Selecting Pim's card returns cleanly to Pim's single-member desk.
    const pimCard = [...cards].find((c) => c.dataset.job === "j-pim")!;
    act(() => pimCard.click());
    await settle();
    expect(q("desk-many")).toBeNull();
    expect(getStore().getState().ui.canvas).toEqual({ kind: "draft", job: "j-pim" });

    // Reopen DeskMany, then drop below 2 jobs (!showTabs) -> manyOpen resets so returning to 2 jobs opens single-job view.
    act(() => q("desk-many-toggle")!.click());
    await settle();
    expect(q("desk-many")).not.toBeNull();
    act(() => {
      getStore().dispatch({
        type: "chat.opened",
        bot: "buddy",
        now: Date.UTC(2026, 11, 28, 9, 3),
        res: {
          session_id: "s-1",
          running: false,
          model: "m",
          provider: "p",
          reasoning: "",
          messages: [
            { id: "m1", role: "user", text: "Single job only", ts: Date.UTC(2026, 11, 28, 9, 0) / 1000 },
            { id: "m3", role: "assistant", text: "Started for Pim", ts: Date.UTC(2026, 11, 28, 9, 1) / 1000, job: { id: "j-pim", draft: true, who: "Pim" } },
          ],
        },
      });
    });
    await settle();
    expect(q("canvas-tabs")).toBeNull();
    expect(q("desk-many")).toBeNull();

    // Bring back 2 jobs: should stay in single-job view (not stale DeskMany).
    act(() => {
      getStore().dispatch({
        type: "chat.opened",
        bot: "buddy",
        now: Date.UTC(2026, 11, 28, 9, 4),
        res: {
          session_id: "s-1",
          running: false,
          model: "m",
          provider: "p",
          reasoning: "",
          messages: [
            { id: "m1", role: "user", text: "Prepare seasonal launch", ts: Date.UTC(2026, 11, 28, 9, 0) / 1000 },
            { id: "m2", role: "assistant", text: "Started for Nam", ts: Date.UTC(2026, 11, 28, 9, 0) / 1000 + 1, job: { id: "j-nam", draft: false, who: "Nam" } },
            { id: "m3", role: "assistant", text: "Started for Pim", ts: Date.UTC(2026, 11, 28, 9, 1) / 1000, job: { id: "j-pim", draft: true, who: "Pim" } },
          ],
        },
      });
    });
    await settle();
    expect(q("canvas-tabs")).not.toBeNull();
    expect(q("desk-many")).toBeNull();

    // Reopen DeskMany, then close directly via DeskMany's header close button (for narrow overlays).
    act(() => q("desk-many-toggle")!.click());
    await settle();
    const closeBtn = q("canvas-close")!;
    expect(closeBtn).not.toBeNull();
    act(() => closeBtn.click());
    await settle();
    expect(getStore().getState().ui.canvas).toBeNull();

    // Reopen canvas & DeskMany, then switch workspace -> DeskMany closes cleanly so prior shop state never leaks.
    act(() => getStore().actions.openCanvas({ kind: "job", job: "j-nam" }));
    await settle();
    act(() => q("desk-many-toggle")!.click());
    await settle();
    expect(q("desk-many")).not.toBeNull();
    act(() => {
      getStore().dispatch({
        type: "shops",
        current: "shop-b",
        list: [
          { id: "shop-a", name: "Northlight", owner: "Fon", role: "owner" },
          { id: "shop-b", name: "Riverfront", owner: "Fon", role: "owner" },
        ],
        left: [],
      });
    });
    await settle();
    expect(q("desk-many")).toBeNull();
  });

  it("renders standalone DeskMany with View one callback and keeps ManutSuggestion in ChatAsk card styling", async () => {
    const onSelect = vi.fn();
    const onViewOne = vi.fn();
    act(() =>
      root.render(
        <DeskMany
          tabs={[
            { id: "j-nam", kind: "job", title: "Reply to waiting customers", stage: "working", bot: "nam" },
            { id: "j-pim", kind: "draft", title: "Seasonal post draft", stage: "drafted", bot: "pim" },
          ]}
          bots={BOTS}
          onSelect={onSelect}
          onViewOne={onViewOne}
        />,
      ),
    );
    act(() => q("desk-many-single")!.click());
    expect(onViewOne).toHaveBeenCalledTimes(1);

    const suggestion: JobSuggestion = {
      key: "season:new_year:2027",
      reason: "upcoming_date",
      event: "new_year",
      daysUntil: 7,
      job: { kind: "post", member: "pim" },
    };
    const calls: SuggestionCalls = {
      read: vi.fn(async (shop: string) => ({ shop, suggestion })),
      dismiss: vi.fn(async (_s: string, key: string) => ({ ok: true as const, key })),
      accept: vi.fn(),
    };
    act(() => root.render(<ManutSuggestion running={false} calls={calls} />));
    await settle();
    const card = q("manut-suggestion")!;
    expect(card.classList.contains("suggest-row")).toBe(true);
    expect(card.querySelector('[data-face="buddy"]')?.getAttribute("style")).toContain("34px");
  });
});
