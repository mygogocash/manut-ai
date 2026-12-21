// @vitest-environment jsdom
// Safe draft routine panel from a finished job (#1126): zero bridge calls in preview, 3-check confirmation gate before
// Turn it on, changing member clears its check, paused team and removed member honest states, role changes before Save
// and Turn it on, workspace switch invalidation, lost-save retry with the exact same createId, failed runs read, and
// keyboard-only navigation with focus restoration.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { pinComputerZone } from "../lib/zone";
import type { Job } from "../runtime/mission";
import { OpError } from "../runtime/mock/host";
import type { NewRoutine, RoutineRow } from "../runtime/routines";
import { RoutineDraftPanel, type RoutineDraftActions, type RoutineDraftPanelProps } from "./RoutineDraftPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 10, 22, 3, 0); // 2026-11-22 10:00 Asia/Bangkok

const BASE_JOB: Pick<Job, "id" | "goal" | "again" | "recipients" | "bot" | "stage"> = {
  id: "job-1",
  goal: "Write a weekly studio update.",
  again: null,
  recipients: [],
  bot: "pim",
  stage: "checked",
};

const ROW = (over: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "rt-draft-1",
  name: "Write a weekly studio update.",
  when: "Every day at 08:00",
  action: "draft",
  asksFirst: false,
  enabled: false,
  next: null,
  timeZone: "Asia/Bangkok",
  removable: true,
  nightReplies: null,
  nightRepliesAllowable: false,
  nightWindow: null,
  lastRun: null,
  recentRuns: [],
  member: "pim",
  pausedReason: "draft",
  pausedWithEveryone: false,
  waitingForYou: false,
  allowanceOffer: false,
  ...over,
});

let host: HTMLDivElement;
let root: Root;

const q = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);

function makeActions(over: Partial<RoutineDraftActions> = {}) {
  return {
    routineCreate: vi.fn(async (_shop: string | null, _params: NewRoutine) => ({ routine: ROW() })),
    routineResume: vi.fn(async (_shop: string | null, _id: string) => ({
      routine: ROW({ enabled: true, pausedReason: null, next: NOW / 1000 + 3600 }),
    })),
    routineList: vi.fn(async (_opts?: { fresh?: boolean }) => ({ shop: "shop-a", routines: [] as RoutineRow[] })),
    ...over,
  };
}

function render(over: Partial<RoutineDraftPanelProps> = {}) {
  const actions = over.actions ?? makeActions();
  const props: RoutineDraftPanelProps = {
    job: BASE_JOB,
    shop: "shop-a",
    owner: true,
    timeZone: "Asia/Bangkok",
    teamMembers: ["nam", "pim", "ton"],
    teamPaused: false,
    nowMs: NOW,
    actions,
    newCreateId: () => "cid-fixed-1",
    onClose: vi.fn(),
    onOpenAutomations: vi.fn(),
    ...over,
  };
  act(() => {
    root.render(<RoutineDraftPanel {...props} />);
  });
  return { props, actions };
}

function setSelect(el: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function clickCheck(id: string) {
  const box = q<HTMLInputElement>(id)!;
  act(() => {
    box.click();
  });
}

beforeEach(() => {
  setLang("en");
  pinComputerZone("Asia/Bangkok");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pinComputerZone(null);
  setLang("en");
});

describe("RoutineDraftPanel (#1126)", () => {
  it("renders a safe preview with zero bridge calls on mount and while editing", () => {
    const { actions } = render();
    expect(q("routine-draft-preview-who")?.textContent).toBe("Pim");
    expect(q("routine-draft-preview-when")?.textContent).toBe("Every day at 08:00");
    expect(host.querySelectorAll('[data-testid="routine-draft-next-run"]')).toHaveLength(3);
    expect(q("routine-draft-promise")?.textContent).toBe("Nothing runs until you turn it on.");
    // Edit schedule and kind: still zero bridge calls.
    setSelect(q<HTMLSelectElement>("routine-when")!, "stock");
    expect(q("routine-draft-state-stock")?.textContent).toBe("Waits for a stock update");
    expect(host.querySelectorAll('[data-testid="routine-draft-next-run"]')).toHaveLength(0);
    expect(actions.routineCreate).not.toHaveBeenCalled();
    expect(actions.routineResume).not.toHaveBeenCalled();
    expect(actions.routineList).not.toHaveBeenCalled();
    // Single polite live region.
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it("saves as draft without needing a checklist, requires all 3 checks to turn on, and clears the member check when member changes", async () => {
    const { props, actions } = render();
    // No checklist before saving as draft.
    expect(q("routine-draft-confirm")).toBeNull();
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(actions.routineCreate).toHaveBeenCalledTimes(1);
    expect(actions.routineCreate).toHaveBeenCalledWith("shop-a", {
      name: "Write a weekly studio update.",
      action: "draft",
      trigger: { kind: "daily", at: "08:00" },
      timeZone: "Asia/Bangkok",
      member: "pim",
      draft: true,
      createId: "cid-fixed-1",
    });
    expect(q("routine-draft-confirm")).not.toBeNull();
    // No night-replies offer belongs here (#1091).
    expect(host.textContent).not.toMatch(/night replies/i);
    // Open in Automations is present.
    expect(q("routine-draft-open-automations")).not.toBeNull();

    const turnOnBtn = () => q<HTMLButtonElement>("routine-draft-turn-on")!;
    expect(turnOnBtn().disabled).toBe(true);

    // Tick 2 of 3 checks: Turn it on stays disabled.
    clickCheck("routine-draft-check-who");
    clickCheck("routine-draft-check-when");
    expect(q<HTMLInputElement>("routine-draft-check-who")!.checked).toBe(true);
    expect(q<HTMLInputElement>("routine-draft-check-when")!.checked).toBe(true);
    expect(turnOnBtn().disabled).toBe(true);

    // Changing member clears its check and keeps Turn it on disabled.
    setSelect(q<HTMLSelectElement>("routine-draft-member")!, "ton");
    expect(q<HTMLInputElement>("routine-draft-check-who")!.checked).toBe(false);
    expect(q<HTMLInputElement>("routine-draft-check-when")!.checked).toBe(true);
    expect(q("routine-draft-dirty")).not.toBeNull();
    expect(turnOnBtn().disabled).toBe(true);

    // Save the updated draft, tick all 3 checks, then Turn it on calls routineResume.
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    clickCheck("routine-draft-check-who");
    clickCheck("routine-draft-check-when");
    clickCheck("routine-draft-check-asks");
    expect(turnOnBtn().disabled).toBe(false);
    await act(async () => {
      turnOnBtn().click();
      await Promise.resolve();
    });
    expect(actions.routineResume).toHaveBeenCalledWith("shop-a", "rt-draft-1");
    expect(q("routine-draft-status")?.textContent).toBe("Routine turned on.");
    // Focus moved onto Open in Automations before Turn it on unmounted.
    expect(document.activeElement).toBe(q("routine-draft-open-automations"));
    act(() => q("routine-draft-open-automations")!.click());
    expect(props.onOpenAutomations).toHaveBeenCalledWith("pim:rt-draft-1");
  });

  it("shows honest paused team and removed member states with zero run times", () => {
    render({ teamPaused: true });
    expect(q("routine-draft-state-paused")?.textContent).toBe("Paused with everyone");
    expect(host.querySelectorAll('[data-testid="routine-draft-next-run"]')).toHaveLength(0);

    // Member removed from team: prefill leaves member unset, no run times, asks person to pick.
    render({ teamMembers: ["nam", "ton"], job: { ...BASE_JOB, bot: "pim" } });
    expect(q<HTMLSelectElement>("routine-draft-member")!.value).toBe("");
    expect(q("routine-draft-state-member-off")).not.toBeNull();
    expect(host.querySelectorAll('[data-testid="routine-draft-next-run"]')).toHaveLength(0);
  });

  it("refuses Save and Turn it on when role changes to helper, sending zero bridge calls", async () => {
    const actions = makeActions();
    const { props } = render({ actions, owner: true });

    // Role flips to helper before Save.
    act(() => root.render(<RoutineDraftPanel {...props} owner={false} />));
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(actions.routineCreate).not.toHaveBeenCalled();
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.err.ownerOnly"));

    // Restore owner, save draft, tick all 3 checks, then role flips to helper before Turn it on.
    act(() => root.render(<RoutineDraftPanel {...props} owner={true} />));
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    clickCheck("routine-draft-check-who");
    clickCheck("routine-draft-check-when");
    clickCheck("routine-draft-check-asks");
    act(() => root.render(<RoutineDraftPanel {...props} owner={false} />));
    await act(async () => {
      q("routine-draft-turn-on")!.click();
      await Promise.resolve();
    });
    expect(actions.routineResume).not.toHaveBeenCalled();
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.err.ownerOnly"));
  });

  it("drops an in-flight save and closes cleanly when workspace switches before the save resolves", async () => {
    let finish: (v: { routine: RoutineRow }) => void = () => {};
    const actions = makeActions({
      routineCreate: vi.fn(() => new Promise<{ routine: RoutineRow }>((yes) => (finish = yes))),
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const { props } = render({ actions, onSaved, onClose, shop: "shop-a" });
    act(() => {
      q("routine-draft-save")!.click();
    });
    expect(actions.routineCreate).toHaveBeenCalledTimes(1);

    // Switch to shop-b while save is still in flight.
    act(() => {
      root.render(<RoutineDraftPanel {...props} shop="shop-b" />);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    // Simulate parent unmounting the panel on close.
    act(() => root.render(null));

    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    await act(async () => {
      finish({ routine: ROW() });
      await Promise.resolve();
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("shows 'Couldn't confirm it was saved', refreshes routine.list fresh, and reuses the exact same createId on retry", async () => {
    let ids = 0;
    const seenIds: string[] = [];
    const actions = makeActions({
      routineCreate: vi.fn(async (_shop, params) => {
        seenIds.push(params.createId ?? "");
        if (seenIds.length === 1) throw new OpError("timeout", "Request timed out");
        return { routine: ROW() };
      }),
    });
    render({ actions, newCreateId: () => `cid-${++ids}` });

    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-status")?.textContent).toContain("Couldn't confirm it was saved");
    expect(actions.routineList).toHaveBeenCalledWith({ fresh: true });
    expect(q("routine-draft-confirm")).toBeNull();

    // Second press sends the EXACT SAME createId.
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(seenIds).toEqual(["cid-1", "cid-1"]);
    expect(q("routine-draft-confirm")).not.toBeNull();
  });

  it("shows 'Couldn't load runs' rather than 'No runs yet' when reading runs fails", async () => {
    const actions = makeActions({
      routineCreate: vi.fn(async () => ({ routine: ROW({ lastRun: "unknown", recentRuns: undefined }) })),
      routineResume: vi.fn(async () => ({ routine: ROW({ enabled: true, pausedReason: null, lastRun: null, recentRuns: [] }) })),
      routineList: vi.fn(async () => {
        throw new OpError("unavailable", "API down");
      }),
    });
    render({ actions });
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-runs-failed")?.textContent).toBe("Couldn't load runs");
    expect(q("routine-draft-runs")?.textContent).not.toContain("No runs yet");

    // Turn on with confirmed empty runs -> shows "No runs yet.", then Check runs fails -> switches to "Couldn't load runs".
    clickCheck("routine-draft-check-who");
    clickCheck("routine-draft-check-when");
    clickCheck("routine-draft-check-asks");
    await act(async () => {
      q("routine-draft-turn-on")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-runs-empty")?.textContent).toBe("No runs yet.");
    await act(async () => {
      q("routine-draft-check-runs")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-runs-failed")?.textContent).toBe("Couldn't load runs");
    expect(q("routine-draft-runs")?.textContent).not.toContain("No runs yet");
  });

  it("shows field error on member for wrong_member, honest member_off on resume, keeps form values, and closes on Escape", async () => {
    const onClose = vi.fn();
    const actions = makeActions({
      routineCreate: vi.fn(async () => {
        throw new OpError("wrong_member", "wrong");
      }),
    });
    render({ actions, onClose });
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-member-error")?.textContent).toBe(t("routines.problem.member"));
    expect(q<HTMLInputElement>("routine-draft-name")!.value).toBe("Write a weekly studio update.");

    // Escape closes when not busy.
    act(() => {
      q("job-again-panel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // member_off refusal on resume shows honest wording.
    const actionsOff = makeActions({
      routineResume: vi.fn(async () => {
        throw new OpError("member_off", "off");
      }),
    });
    render({ actions: actionsOff });
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    clickCheck("routine-draft-check-who");
    clickCheck("routine-draft-check-when");
    clickCheck("routine-draft-check-asks");
    await act(async () => {
      q("routine-draft-turn-on")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.err.memberOff"));
    expect(q("routine-draft-active")).toBeNull();
  });

  it("shows the partial outcome line for partly jobs", () => {
    render({
      job: {
        ...BASE_JOB,
        stage: "partly",
        recipients: [
          { name: "Ploy", status: "delivered" },
          { name: "Mint", status: "read" },
          { name: "Nok", status: "failed" },
        ],
        bot: "nam",
      },
    });
    expect(q("routine-draft-partly")?.textContent).toContain("2 of 3 went out");
  });
});
