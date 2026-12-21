// @vitest-environment jsdom
// Safe draft routine panel from a finished job (#1126): zero bridge calls in preview, single-routine guarantee per job
// (no duplicate routines on save-twice, edit-after-save, lost-save-then-reopen, or turn-on-then-save), offline vs
// unavailable distinction, 3-check confirmation gate before Turn it on, paused team and removed member honest states,
// role changes before Save and Turn it on, workspace switch invalidation, failed runs read, and keyboard-only flow.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { pinComputerZone } from "../lib/zone";
import type { Job } from "../runtime/mission";
import { OpError } from "../runtime/mock/host";
import type { NewRoutine, RoutineRow } from "../runtime/routines";
import { clearPendingDraftSaves, RoutineDraftPanel, type RoutineDraftActions, type RoutineDraftPanelProps } from "./RoutineDraftPanel";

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

/** Stateful API-like fake that mints a distinct id for each new createId, replays matching createId + body, and throws
 *  409 create_id_reused on mismatched reuse, so any duplicate-create bug actually creates two routines. */
function makeStatefulActions(over: Partial<RoutineDraftActions> = {}) {
  let seq = 0;
  const created: RoutineRow[] = [];
  const byCreateId = new Map<string, { routine: RoutineRow; fingerprint: string }>();
  const routineCreate = vi.fn(async (_shop: string | null, params: NewRoutine) => {
    const fingerprint = JSON.stringify({
      name: params.name,
      action: params.action,
      trigger: params.trigger,
      timeZone: params.timeZone,
      member: params.member,
      draft: params.draft,
    });
    if (params.createId) {
      const prior = byCreateId.get(params.createId);
      if (prior) {
        if (prior.fingerprint === fingerprint) return { routine: prior.routine };
        throw new OpError("create_id_reused", "reused");
      }
    }
    const row = ROW({
      id: `rt-draft-${++seq}`,
      name: params.name,
      action: params.action,
      member: params.member ?? "pim",
      timeZone: params.timeZone ?? "Asia/Bangkok",
      enabled: params.draft !== true,
      pausedReason: params.draft === true ? "draft" : null,
    });
    created.push(row);
    if (params.createId) byCreateId.set(params.createId, { routine: row, fingerprint });
    return { routine: row };
  });
  const routineResume = vi.fn(async (_shop: string | null, id: string) => {
    const found = created.find((r) => r.id === id) ?? ROW({ id });
    const nextRow: RoutineRow = { ...found, enabled: true, pausedReason: null, next: NOW / 1000 + 3600 };
    return { routine: nextRow };
  });
  const routineList = vi.fn(async (_opts?: { fresh?: boolean }) => ({ shop: "shop-a", routines: [...created] }));
  return {
    created,
    actions: { routineCreate, routineResume, routineList, ...over },
  };
}

let host: HTMLDivElement;
let root: Root;

const q = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);

function render(over: Partial<RoutineDraftPanelProps> = {}) {
  let cidSeq = 0;
  const stateful = makeStatefulActions();
  const actions = over.actions ?? stateful.actions;
  const props: RoutineDraftPanelProps = {
    job: BASE_JOB,
    shop: "shop-a",
    owner: true,
    timeZone: "Asia/Bangkok",
    teamMembers: ["nam", "pim", "ton"],
    teamPaused: false,
    nowMs: NOW,
    actions,
    newCreateId: () => `cid-${++cidSeq}`,
    onClose: vi.fn(),
    onOpenAutomations: vi.fn(),
    ...over,
  };
  act(() => {
    root.render(<RoutineDraftPanel {...props} />);
  });
  return { props, actions, created: stateful.created };
}

function setSelect(el: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function setInput(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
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
  clearPendingDraftSaves();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearPendingDraftSaves();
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

  it("never creates duplicate routines across save-twice, edit-after-save, or turn-on-then-save, requires 3 checks to turn on, and hides the draft promise once on", async () => {
    const { props, actions, created } = render();
    // No checklist before saving as draft.
    expect(q("routine-draft-confirm")).toBeNull();
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(actions.routineCreate).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(1);
    expect(actions.routineCreate).toHaveBeenCalledWith("shop-a", {
      name: "Write a weekly studio update.",
      action: "draft",
      trigger: { kind: "daily", at: "08:00" },
      timeZone: "Asia/Bangkok",
      member: "pim",
      draft: true,
      createId: "cid-1",
    });

    // After saving: Save button is gone and all form fields are locked so neither save-twice nor edit-after-save can mint a second routine.
    expect(q("routine-draft-save")).toBeNull();
    expect(q<HTMLInputElement>("routine-draft-name")!.disabled).toBe(true);
    expect(q<HTMLSelectElement>("routine-draft-member")!.disabled).toBe(true);
    expect(q<HTMLSelectElement>("routine-when")!.disabled).toBe(true);
    // Attempting to submit the form again creates nothing.
    await act(async () => {
      q<HTMLFormElement>("routine-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(actions.routineCreate).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(1);

    // No night-replies offer belongs here (#1091); Open in Automations is present.
    expect(host.textContent).not.toMatch(/night replies/i);
    expect(q("routine-draft-open-automations")).not.toBeNull();

    // Two of three checks leaves Turn it on disabled.
    const turnOnBtn = () => q<HTMLButtonElement>("routine-draft-turn-on")!;
    expect(turnOnBtn().disabled).toBe(true);
    clickCheck("routine-draft-check-who");
    clickCheck("routine-draft-check-when");
    expect(turnOnBtn().disabled).toBe(true);

    // Checking the third box enables Turn it on, turning on calls routineResume, hides "Nothing runs until you turn it on.", and still leaves no Save button.
    clickCheck("routine-draft-check-asks");
    expect(turnOnBtn().disabled).toBe(false);
    await act(async () => {
      turnOnBtn().click();
      await Promise.resolve();
    });
    expect(actions.routineResume).toHaveBeenCalledWith("shop-a", "rt-draft-1");
    expect(q("routine-draft-status")?.textContent).toBe("Routine turned on.");
    expect(q("routine-draft-promise")).toBeNull();
    expect(q("routine-draft-save")).toBeNull();
    // Focus moved onto Open in Automations before Turn it on unmounted.
    expect(document.activeElement).toBe(q("routine-draft-open-automations"));
    // Submitting the locked form after turning on still creates nothing.
    await act(async () => {
      q<HTMLFormElement>("routine-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(actions.routineCreate).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(1);

    act(() => q("routine-draft-open-automations")!.click());
    expect(props.onOpenAutomations).toHaveBeenCalledWith("pim:rt-draft-1");
  });

  it("distinguishes offline (never sent, keeps form editable) from unavailable (unknown outcome, locks fields and resends exact same createId + body even after close and reopen)", async () => {
    let cidSeq = 0;
    const seen: NewRoutine[] = [];
    let mode: "offline" | "unavailable" | "ok" = "offline";
    const stateful = makeStatefulActions();
    const routineCreate = vi.fn(async (shop: string | null, params: NewRoutine) => {
      seen.push(params);
      if (mode === "offline") throw new OpError("offline", t("rt.offline"));
      if (mode === "unavailable") throw new OpError("unavailable", t("rt.change.noReply"));
      return stateful.actions.routineCreate(shop, params);
    });
    const actions = { ...stateful.actions, routineCreate };
    const nextId = () => `cid-${++cidSeq}`;

    // 1. Offline: refused before sending -> fields remain editable, no fresh routineList, no unknown-outcome message.
    const { props } = render({ actions, newCreateId: nextId });
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-status")?.textContent).toBe(t("rt.offline"));
    expect(actions.routineList).not.toHaveBeenCalled();
    expect(q<HTMLInputElement>("routine-draft-name")!.disabled).toBe(false);
    // Edit name while still editable after offline.
    setInput(q<HTMLInputElement>("routine-draft-name")!, "Edited after offline");

    // 2. Unavailable (lost/unknown outcome): shows "Couldn't confirm it was saved", refreshes routine.list fresh, locks fields.
    mode = "unavailable";
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-status")?.textContent).toContain("Couldn't confirm it was saved");
    expect(actions.routineList).toHaveBeenCalledWith({ fresh: true });
    expect(q<HTMLInputElement>("routine-draft-name")!.disabled).toBe(true);
    expect(q<HTMLSelectElement>("routine-draft-member")!.disabled).toBe(true);

    // 3. Close and reopen the panel for the same workspace + job: fields stay locked and Save resends the EXACT SAME createId and body.
    act(() => root.render(null));
    act(() => root.render(<RoutineDraftPanel {...props} actions={actions} newCreateId={nextId} />));
    expect(q<HTMLInputElement>("routine-draft-name")!.disabled).toBe(true);
    expect(q<HTMLInputElement>("routine-draft-name")!.value).toBe("Edited after offline");
    expect(q("routine-draft-status")?.textContent).toContain("Couldn't confirm it was saved");

    mode = "ok";
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(seen).toHaveLength(3);
    expect(seen[1]!.createId).toBe("cid-2");
    expect(seen[2]).toEqual(seen[1]);
    expect(stateful.created).toHaveLength(1);
    expect(q("routine-draft-confirm")).not.toBeNull();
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
    const { actions } = makeStatefulActions();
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
    const { actions } = makeStatefulActions({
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

  it("shows 'Couldn't load runs' rather than 'No runs yet' when reading runs fails", async () => {
    const { actions } = makeStatefulActions({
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

  it("keeps focus inside the panel on Enter submit while busy, restores focus on refusal, and supports keyboard-only completion and Escape close", async () => {
    let rejectFirst: (err: Error) => void = () => {};
    let attempt = 0;
    const onClose = vi.fn();
    const stateful = makeStatefulActions();
    const actions = {
      ...stateful.actions,
      routineCreate: vi.fn((shop: string | null, params: NewRoutine) => {
        attempt += 1;
        if (attempt === 1) return new Promise<{ routine: RoutineRow }>((_yes, no) => (rejectFirst = no));
        return stateful.actions.routineCreate(shop, params);
      }),
    };
    render({ actions, onClose });

    // 1. Focus name input and submit with Enter: focus moves to panel container before input disables (never document.body).
    const nameInput = q<HTMLInputElement>("routine-draft-name")!;
    nameInput.focus();
    expect(document.activeElement).toBe(nameInput);
    act(() => {
      q<HTMLFormElement>("routine-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(nameInput.disabled).toBe(true);
    expect(document.activeElement).toBe(q("job-again-panel"));
    expect(document.activeElement).not.toBe(document.body);

    // 2. Refusal (`wrong_member`): restores focus to the member select and keeps typed values.
    await act(async () => {
      rejectFirst(new OpError("wrong_member", "wrong"));
      await Promise.resolve();
    });
    expect(q("routine-draft-member-error")?.textContent).toBe(t("routines.problem.member"));
    expect(document.activeElement).toBe(q("routine-draft-member"));
    expect(nameInput.value).toBe("Write a weekly studio update.");

    // 3. Submit again -> succeeds and moves focus onto the first confirmation checkbox.
    await act(async () => {
      q<HTMLFormElement>("routine-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(q("routine-draft-check-who"));

    // 4. Escape closes the panel when idle.
    act(() => {
      q("job-again-panel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows honest member_off on resume and partial outcome line for partly jobs", async () => {
    const { actions } = makeStatefulActions({
      routineResume: vi.fn(async () => {
        throw new OpError("member_off", "off");
      }),
    });
    render({
      actions,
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
});
