// @vitest-environment jsdom
// Tests for item 385d (the screen part): several team members on one job shown as rows on one desk,
// each with a small page, waiting-on dependency words, failed upstream stopping downstream parts with
// clear words, owner-only Stop cascading across every part without deciding open approvals, each part
// asking for its own yes, drill-down to one member's desk and back, workspace isolation, and old-server fallback.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MultiJobPlan } from "../../../../packages/team-mail/src/multiJob";
import { setLang, type Lang } from "../i18n";
import type { Bot } from "../lib/protocol";
import type { Job } from "../runtime/mission";
import { getStore } from "../state/store";
import { CanvasHost } from "./CanvasHost";
import { DESK_MANY_ENABLED, isDeskManyEnabled } from "./DeskMany";
import { MULTI_JOB_COPY, multiJobText, type MultiJobKey } from "./multiJobCopy";
import { MultiJobDesk } from "./MultiJobDesk";
import { canStopMultiJob, deriveMultiJobDesk } from "./multiJobDeskState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOCALES: readonly Lang[] = ["en", "th", "ja", "ko", "zh"];
const POLITE_PARTICLES = /ครับ|ค่ะ|คะ|นะครับ|นะคะ/;
const PLACEHOLDER_RE = /\{(\w+)\}/g;
const NOW = Date.UTC(2027, 0, 2, 10, 0);
const S = NOW / 1000;

const BOTS: Bot[] = [
  { name: "buddy", display_name: "Manut", description: "", is_default: true, model: "m", provider: "p", status: "online", running: false },
  { name: "nam", display_name: "Nam", description: "", is_default: false, model: "m", provider: "p", status: "online", running: false },
  { name: "pim", display_name: "Pim", description: "", is_default: false, model: "m", provider: "p", status: "online", running: false },
  { name: "ton", display_name: "Ton", description: "", is_default: false, model: "m", provider: "p", status: "online", running: false },
];

const placeholdersOf = (text: string): string[] => [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).sort();

function makePartJob(over: Partial<Job> & { id: string; bot: string }): Job {
  return {
    title: "Work part",
    stage: "working",
    at: S,
    rev: 1,
    goal: "Complete this part.",
    again: null,
    steps: [{ stage: "working", at: S }],
    summary: "",
    recipients: [],
    costSatang: 5,
    tookSeconds: null,
    trace: [],
    ...over,
  };
}

describe("385d five-locale copy parity and wording hygiene", () => {
  afterEach(() => setLang("en"));

  it("keeps key and placeholder parity across en, th, ja, ko, zh with everyday words and zero polite particles", () => {
    const enKeys = Object.keys(MULTI_JOB_COPY.en).sort() as MultiJobKey[];
    expect(enKeys.length).toBeGreaterThan(0);

    for (const loc of LOCALES) {
      const table = MULTI_JOB_COPY[loc];
      expect(Object.keys(table).sort(), loc).toEqual(enKeys);
      for (const key of enKeys) {
        const val = table[key];
        expect(val.trim().length, `${loc}.${key}`).toBeGreaterThan(0);
        expect(placeholdersOf(val), `${loc}.${key}`).toEqual(placeholdersOf(MULTI_JOB_COPY.en[key]));
        expect(val, `${loc}.${key} no Buddy`).not.toMatch(/\bBuddy\b/i);
        expect(val, `${loc}.${key} no em-dash`).not.toContain("\u2014");
        if (loc === "en") expect(val, `${loc}.${key} no shop`).not.toMatch(/\bshop\b/i);
        if (loc === "th") {
          expect(val, `${loc}.${key} no polite particle`).not.toMatch(POLITE_PARTICLES);
          expect(val, `${loc}.${key} uses แชต`).not.toContain("แชท");
        }
      }
    }

    setLang("th");
    expect(multiJobText("mj.progress", { done: 1, total: 3 })).toBe("เสร็จแล้ว 1 จาก 3 ส่วน");
    setLang("en");
    expect(multiJobText("mj.progress", { done: 1, total: 3 })).toBe("1 of 3 parts done");
  });
});

describe("385d pure multi-member desk state derivation", () => {
  afterEach(() => setLang("en"));

  it("derives waiting-on dependency words, small page previews with masking, and owner-only Stop eligibility", () => {
    const syntheticKey = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    const plan: MultiJobPlan = {
      version: 1,
      groupId: "grp-launch",
      stopped: false,
      parts: [
        { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "running", taskId: "worker-task-ton" },
        { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "waiting" },
        { partId: "reply", member: "nam", title: "Reply to Ploy", dependsOn: [], status: "awaiting_owner", taskId: "worker-task-nam" },
      ],
    };

    const partJobs: Record<string, Job> = {
      "worker-task-ton": makePartJob({
        id: "worker-task-ton",
        bot: "ton",
        title: "the prices",
        stage: "working",
        trace: [
          {
            stepId: "s1",
            confirmedDone: false,
            tool: "facts.read",
            found: "Reading confirmed facts",
            ms: 200,
            costSatang: 0,
            tokens: null,
            result: "running",
            saw: `Price list for ploy@example.com with ${syntheticKey}\nIced Latte ฿85`,
            live: { kind: "read_facts", status: "running", member: "ton", page: "facts", customerMasked: true },
          },
        ],
      }),
      "worker-task-nam": makePartJob({
        id: "worker-task-nam",
        bot: "nam",
        title: "Reply to Ploy",
        stage: "proposed",
        draft: "Yes, we are open until 20:00 tonight.",
      }),
    };

    const ownerView = deriveMultiJobDesk(plan, partJobs, {
      isOwner: true,
      memberLabel: (id) => BOTS.find((b) => b.name === id)?.display_name ?? id,
    });
    expect(ownerView.canStop).toBe(true);
    expect(ownerView.hasAwaitingOwner).toBe(true);
    expect(ownerView.rows).toHaveLength(3);

    // Running Ton row has small page with secrets & email masked.
    expect(ownerView.rows[0]).toMatchObject({
      partId: "prices",
      memberName: "Ton",
      busy: true,
      canOpenDesk: true,
      needsApproval: false,
    });
    expect(ownerView.rows[0].smallPage?.text).toContain("Iced Latte ฿85");
    expect(ownerView.rows[0].smallPage?.text).not.toContain(syntheticKey);
    expect(ownerView.rows[0].smallPage?.text).not.toContain("ploy@example.com");
    expect(ownerView.rows[0].smallPage?.masked).toBe(true);

    // Waiting Pim row states explicitly what it waits for and fabricates NO small page.
    expect(ownerView.rows[1]).toMatchObject({
      partId: "post",
      memberName: "Pim",
      busy: false,
      note: "Starts when Ton finishes the prices",
      smallPage: null,
      canOpenDesk: false,
    });

    // Awaiting-owner Nam row opens in Needs you and shows its own draft preview.
    expect(ownerView.rows[2]).toMatchObject({
      partId: "reply",
      memberName: "Nam",
      busy: false,
      needsApproval: true,
      canOpenDesk: true,
    });
    expect(ownerView.rows[2].smallPage?.text).toContain("open until 20:00");

    // Helpers can view rows, NEVER stop.
    expect(canStopMultiJob(plan, true)).toBe(true);
    expect(canStopMultiJob(plan, false)).toBe(false);
  });

  it("shows failed upstream reason and blocks direct & transitive downstream parts with clear words, and clears busy after Stop", () => {
    const failedPlan: MultiJobPlan = {
      version: 1,
      groupId: "grp-fail",
      stopped: false,
      parts: [
        { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "failed", reason: "not_connected", taskId: "worker-task-ton" },
        { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "blocked", blockedBy: "prices", reason: "dependency_failed" },
        { partId: "reply", member: "nam", title: "Reply customers", dependsOn: ["post"], status: "blocked", blockedBy: "prices", reason: "dependency_failed" },
      ],
    };

    const failedView = deriveMultiJobDesk(failedPlan, {}, {
      isOwner: true,
      memberLabel: (id) => BOTS.find((b) => b.name === id)?.display_name ?? id,
    });
    expect(failedView.canStop).toBe(false);
    expect(failedView.rows[0].status).toBe("failed");
    expect(failedView.rows[0].busy).toBe(false);
    expect(failedView.rows[1].note).toBe("Stopped because the prices could not finish");
    expect(failedView.rows[2].note).toBe("Stopped because the prices could not finish");
    expect(failedView.rows.every((r) => !r.busy)).toBe(true);

    // Stopped plan: nothing looks busy, awaiting_owner stays open for owner decision, Stop disabled.
    const stoppedPlan: MultiJobPlan = {
      version: 1,
      groupId: "grp-stop",
      stopped: true,
      parts: [
        { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "cancelled", taskId: "worker-task-ton" },
        { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "cancelled" },
        { partId: "reply", member: "nam", title: "Reply to Ploy", dependsOn: [], status: "awaiting_owner", taskId: "worker-task-nam" },
      ],
    };
    const stoppedView = deriveMultiJobDesk(stoppedPlan, {}, {
      isOwner: true,
      memberLabel: (id) => BOTS.find((b) => b.name === id)?.display_name ?? id,
    });
    expect(stoppedView.canStop).toBe(false);
    expect(stoppedView.stopped).toBe(true);
    expect(stoppedView.hasAwaitingOwner).toBe(true);
    expect(stoppedView.rows.every((r) => !r.busy)).toBe(true);
    expect(stoppedView.rows[0].note).toBe("Stopped with the rest of the job");
    expect(stoppedView.rows[2].needsApproval).toBe(true);
  });
});

describe("385d MultiJobDesk UI and CanvasHost integration", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const qa = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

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
        { id: "shop-b", name: "Riverfront", owner: "Fon", role: "helper" },
      ],
      left: [],
    });
    store.dispatch({ type: "select", bot: "buddy" });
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
    store.dispatch({ type: "bots", bots: [] });
    store.dispatch({ type: "shops", current: null, list: [], left: [] });
    vi.restoreAllMocks();
    setLang("en");
  });

  it("renders MultiJobDesk rows, Stop error handling, per-part Needs you button (never approve-all), and hides Stop for helpers", async () => {
    const plan: MultiJobPlan = {
      version: 1,
      groupId: "grp-ui-1",
      stopped: false,
      parts: [
        { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "running", taskId: "worker-task-ton" },
        { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "waiting" },
        { partId: "reply", member: "nam", title: "Reply to Ploy", dependsOn: [], status: "awaiting_owner", taskId: "worker-task-nam" },
      ],
    };
    const onStop = vi.fn();
    const onNeeds = vi.fn();
    const onOpenPart = vi.fn();

    act(() =>
      root.render(
        <MultiJobDesk
          plan={plan}
          partJobs={{
            "worker-task-ton": makePartJob({ id: "worker-task-ton", bot: "ton", summary: "Checking yesterday's prices." }),
          }}
          bots={BOTS}
          isOwner={true}
          stopping={false}
          stopError="Connection lost while stopping."
          onStop={onStop}
          onOpenPart={onOpenPart}
          onNeeds={onNeeds}
          onClose={() => undefined}
        />,
      ),
    );

    expect(q("multi-job-desk")).not.toBeNull();
    expect(qa("multi-job-row")).toHaveLength(3);
    expect(q("multi-job-stop")).not.toBeNull();
    expect(q("multi-job-stop-error")?.textContent).toContain("Connection lost while stopping.");
    expect(q("multi-job-each-asks")?.textContent).toContain("asks for its own yes");
    expect(host.textContent).not.toMatch(/approve all/i);

    act(() => q("multi-job-stop")!.click());
    expect(onStop).toHaveBeenCalledTimes(1);

    act(() => q("multi-job-row-needs")!.click());
    expect(onNeeds).toHaveBeenCalledTimes(1);

    const openButtons = qa("multi-job-row-open");
    expect(openButtons).toHaveLength(2);
    act(() => openButtons[0].click());
    expect(onOpenPart).toHaveBeenCalledWith("worker-task-ton");

    // Busy stopping state preserves focus with aria-disabled="true" + aria-busy="true" and suppresses repeat clicks.
    onStop.mockClear();
    act(() =>
      root.render(
        <MultiJobDesk
          plan={plan}
          partJobs={{}}
          bots={BOTS}
          isOwner={true}
          stopping={true}
          stopError={null}
          onStop={onStop}
          onOpenPart={onOpenPart}
          onNeeds={onNeeds}
        />,
      ),
    );
    const busyStop = q("multi-job-stop")!;
    expect(busyStop.getAttribute("aria-disabled")).toBe("true");
    expect(busyStop.getAttribute("aria-busy")).toBe("true");
    act(() => busyStop.click());
    expect(onStop).not.toHaveBeenCalled();

    // Helper view hides Stop button completely.
    act(() =>
      root.render(
        <MultiJobDesk
          plan={plan}
          partJobs={{}}
          bots={BOTS}
          isOwner={false}
          stopping={false}
          stopError={null}
          onStop={onStop}
          onOpenPart={onOpenPart}
          onNeeds={onNeeds}
        />,
      ),
    );
    expect(q("multi-job-stop")).toBeNull();
  });

  it("mounts MultiJobDesk inside CanvasHost for a multi-member job, cascades Stop, supports Open desk / Back to all parts, clears on shop switch, and falls back on old server", async () => {
    expect(DESK_MANY_ENABLED).toBe(false);
    expect(isDeskManyEnabled()).toBe(false);

    const store = getStore();
    let livePlan: MultiJobPlan = {
      version: 1,
      groupId: "grp-host-1",
      stopped: false,
      parts: [
        { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "running", taskId: "worker-task-ton" },
        { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "waiting" },
      ],
    };

    const tonJob = makePartJob({
      id: "worker-task-ton",
      bot: "ton",
      title: "the prices",
      stage: "working",
      summary: "Gathering prices from confirmed facts.",
    });

    const multiSpy = vi.spyOn(store.actions, "missionMultiJob").mockImplementation(async (jobId) => {
      if (jobId === "grp-host-1" || jobId === "worker-task-ton") {
        return {
          plan: livePlan,
          summary: {
            groupId: livePlan.groupId,
            stage: livePlan.stopped ? "cancelled" : "working",
            stopped: livePlan.stopped,
            total: 2,
            done: 0,
            running: livePlan.stopped ? 0 : 1,
            waiting: livePlan.stopped ? 0 : 1,
            failed: 0,
            blocked: 0,
            cancelled: livePlan.stopped ? 2 : 0,
            awaitingOwner: 0,
          },
        };
      }
      return { plan: null, summary: null };
    });
    vi.spyOn(store.actions, "missionJob").mockResolvedValue(tonJob);
    const stopSpy = vi.spyOn(store.actions, "missionStop").mockImplementation(async (jobId) => {
      expect(jobId).toBe("grp-host-1");
      livePlan = {
        ...livePlan,
        stopped: true,
        parts: livePlan.parts.map((p) => ({ ...p, status: "cancelled", reason: "owner_stopped" })),
      };
      return { job: jobId, already: false };
    });

    store.actions.openCanvas({ kind: "job", job: "worker-task-ton" });
    act(() => root.render(<CanvasHost />));
    await settle();

    // Renders rows on one desk with waiting-on note and Ton's small page preview.
    expect(q("multi-job-desk")).not.toBeNull();
    expect(qa("multi-job-row")).toHaveLength(2);
    expect(host.textContent).toContain("Starts when Ton finishes the prices");
    expect(q("multi-job-small-page")?.textContent).toContain("Gathering prices");

    // Drill down to Ton's individual desk, then return via Back to all parts.
    act(() => q("multi-job-row-open")!.click());
    await settle();
    expect(q("multi-job-desk")).toBeNull();
    expect(q("multi-job-back")).not.toBeNull();

    act(() => q("multi-job-back")!.click());
    await settle();
    expect(q("multi-job-desk")).not.toBeNull();

    // Stop stops EVERY part via missionStop(groupId) and clears busy state.
    act(() => q("multi-job-stop")!.click());
    await settle();
    expect(stopSpy).toHaveBeenCalledWith("grp-host-1");
    expect(q("multi-job-stopped-note")).not.toBeNull();
    expect(q("multi-job-stop")).toBeNull();
    expect(host.textContent).toContain("Stopped with the rest of the job");

    // Switching workspace clears multi-job desk state immediately.
    multiSpy.mockResolvedValue({ plan: null, summary: null });
    act(() => {
      store.dispatch({
        type: "shops",
        current: "shop-b",
        list: [
          { id: "shop-a", name: "Northlight", owner: "Fon", role: "owner" },
          { id: "shop-b", name: "Riverfront", owner: "Fon", role: "helper" },
        ],
        left: [],
      });
    });
    await settle();
    expect(q("multi-job-desk")).toBeNull();
  });

  it("fences out-of-order polls across Stop, preserves MultiJobDesk on transient poll errors, and clears dangling tab aria-controls", async () => {
    const store = getStore();
    const runningPlan: MultiJobPlan = {
      version: 1,
      groupId: "grp-race-1",
      stopped: false,
      parts: [
        { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "running", taskId: "worker-task-ton" },
        { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "waiting" },
      ],
    };
    const stoppedPlan: MultiJobPlan = {
      ...runningPlan,
      stopped: true,
      parts: runningPlan.parts.map((p) => ({ ...p, status: "cancelled", reason: "owner_stopped" })),
    };

    // Put two jobs in the active chat so `showTabs` and `showMulti` are true simultaneously.
    store.dispatch({
      type: "chat.opened",
      bot: "buddy",
      now: NOW,
      res: {
        session_id: "s-multi",
        running: false,
        model: "m",
        provider: "p",
        reasoning: "",
        messages: [
          { id: "m1", role: "user", text: "Run launch", ts: S },
          { id: "m2", role: "assistant", text: "", ts: S + 1, job: { id: "worker-task-ton", draft: false, who: "Ton" } },
          { id: "m3", role: "assistant", text: "", ts: S + 2, job: { id: "worker-task-other", draft: false, who: "Nam" } },
        ],
      },
    });
    vi.spyOn(store.actions, "missionJobs").mockResolvedValue({ jobs: [] });
    vi.spyOn(store.actions, "missionJob").mockResolvedValue(makePartJob({ id: "worker-task-ton", bot: "ton", summary: "Checking." }));

    let resolveStalePoll!: (val: { plan: MultiJobPlan; summary: null }) => void;
    let callCount = 0;
    const multiSpy = vi.spyOn(store.actions, "missionMultiJob").mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) return Promise.resolve({ plan: runningPlan, summary: null });
      if (callCount === 2) {
        return new Promise((resolve) => {
          resolveStalePoll = resolve;
        });
      }
      if (callCount === 3) return Promise.resolve({ plan: stoppedPlan, summary: null });
      return Promise.reject(new Error("transient 503"));
    });
    vi.spyOn(store.actions, "missionStop").mockResolvedValue({ job: "grp-race-1", already: false });

    vi.useFakeTimers();
    try {
      store.actions.openCanvas({ kind: "job", job: "worker-task-ton" });
      act(() => root.render(<CanvasHost />));
      await act(async () => {
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });

      // When both showTabs and showMulti are true, tab buttons must not hold a dangling aria-controls="cv-tabpanel".
      expect(q("canvas-tabs")).not.toBeNull();
      expect(q("multi-job-desk")).not.toBeNull();
      expect(q("canvas-tab-worker-task-ton")?.getAttribute("aria-controls")).toBeNull();

      // Trigger a 5s poll (callCount=2, held in flight), then click Stop (bumps multiSeq + triggers callCount=3 returning stoppedPlan).
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(callCount).toBe(2);

      act(() => q("multi-job-stop")!.click());
      await act(async () => {
        for (let i = 0; i < 8; i += 1) await Promise.resolve();
      });
      expect(callCount).toBe(3);
      expect(q("multi-job-stopped-note")).not.toBeNull();

      // Now resolve the stale pre-Stop poll with runningPlan: it MUST NOT overwrite stopped state!
      await act(async () => {
        resolveStalePoll({ plan: runningPlan, summary: null });
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
      expect(q("multi-job-stopped-note")).not.toBeNull();
      expect(q("multi-job-stop")).toBeNull();

      // Transient error on a later refresh preserves the mounted MultiJobDesk rather than tearing it down.
      multiSpy.mockRejectedValueOnce(new Error("transient 503"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      expect(q("multi-job-desk")).not.toBeNull();

      // Switching to another job clears the previous MultiJobDesk immediately even when the new job's initial lookup fails.
      multiSpy.mockRejectedValueOnce(new Error("transient 503 on job-2"));
      await act(async () => {
        store.actions.openCanvas({ kind: "job", job: "worker-task-other" });
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
      expect(q("multi-job-desk")).toBeNull();
    } finally {
      vi.useRealTimers();
      store.dispatch({ type: "chat.forget", bot: "buddy" });
    }
  });

  it("masks non-OpError failures from stopMulti with the localized fallback instead of raw error text", async () => {
    const store = getStore();
    const runningPlan: MultiJobPlan = {
      version: 1,
      groupId: "grp-err-1",
      stopped: false,
      parts: [
        { partId: "prices", member: "ton", title: "the prices", dependsOn: [], status: "running", taskId: "worker-task-ton" },
        { partId: "post", member: "pim", title: "Promo post", dependsOn: ["prices"], status: "waiting" },
      ],
    };
    vi.spyOn(store.actions, "missionMultiJob").mockResolvedValue({ plan: runningPlan, summary: null });
    vi.spyOn(store.actions, "missionJob").mockResolvedValue(makePartJob({ id: "worker-task-ton", bot: "ton" }));
    vi.spyOn(store.actions, "missionStop").mockRejectedValue(new TypeError("raw internal stack detail"));

    store.actions.openCanvas({ kind: "job", job: "worker-task-ton" });
    act(() => root.render(<CanvasHost />));
    await settle();

    act(() => q("multi-job-stop")!.click());
    await settle();

    const alertText = q("multi-job-stop-error")?.textContent ?? "";
    expect(alertText).toBe("Could not stop every part. Try again.");
    expect(alertText).not.toContain("raw internal stack detail");
  });
});
