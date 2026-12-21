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

  it("treats both offline and unavailable as unknown transport outcomes, locking fields and resending the exact same createId + body across close and reopen", async () => {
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

    // 1. Offline (may occur after send on dropped connections per api_link.rs): awaits fresh routineList reconciliation,
    //    locks fields, retains { createId, body }.
    const { props } = render({ actions, newCreateId: nextId });
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(q("routine-draft-status")?.textContent).toContain("Couldn't confirm it was saved");
    expect(actions.routineList).toHaveBeenCalledWith({ fresh: true });
    expect(q<HTMLInputElement>("routine-draft-name")!.disabled).toBe(true);
    expect(q<HTMLSelectElement>("routine-draft-member")!.disabled).toBe(true);

    // 2. Retrying after offline hits unavailable: still resends exact same cid-1 and body, stays locked.
    mode = "unavailable";
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(seen).toHaveLength(2);
    expect(seen[0]!.createId).toBe("cid-1");
    expect(seen[1]).toEqual(seen[0]);

    // 3. Close and reopen the panel for the same workspace + job: fields stay locked and Save resends the EXACT SAME createId and body.
    act(() => root.render(null));
    act(() => root.render(<RoutineDraftPanel {...props} actions={actions} newCreateId={nextId} />));
    expect(q<HTMLInputElement>("routine-draft-name")!.disabled).toBe(true);
    expect(q("routine-draft-status")?.textContent).toContain("Couldn't confirm it was saved");

    mode = "ok";
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(seen).toHaveLength(3);
    expect(seen[2]).toEqual(seen[0]);
    expect(stateful.created).toHaveLength(1);
    expect(q("routine-draft-confirm")).not.toBeNull();
  });

  it("records the pending save before sending so unmounting mid-save with a lost reply still reuses the exact createId on reopen", async () => {
    let cidSeq = 0;
    const seen: NewRoutine[] = [];
    let rejectInFlight: (err: Error) => void = () => {};
    const stateful = makeStatefulActions();
    let attempt = 0;
    const routineCreate = vi.fn((shop: string | null, params: NewRoutine) => {
      seen.push(params);
      attempt += 1;
      if (attempt === 1) {
        return new Promise<{ routine: RoutineRow }>((_yes, no) => {
          rejectInFlight = no;
        });
      }
      return stateful.actions.routineCreate(shop, params);
    });
    const actions = { ...stateful.actions, routineCreate };
    const nextId = () => `cid-unmount-${++cidSeq}`;

    const { props } = render({ actions, newCreateId: nextId });
    act(() => {
      q("routine-draft-save")!.click();
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.createId).toBe("cid-unmount-1");

    // Unmount mid-request, then lose the response while unmounted.
    act(() => root.render(null));
    await act(async () => {
      rejectInFlight(new OpError("unavailable", t("rt.change.noReply")));
      await Promise.resolve();
    });

    // Reopen the same workspace + job: pending save is restored, fields locked, fresh routineList runs automatically,
    // and retry reuses cid-unmount-1.
    await act(async () => {
      root.render(<RoutineDraftPanel {...props} actions={actions} newCreateId={nextId} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(q<HTMLInputElement>("routine-draft-name")!.disabled).toBe(true);
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual(seen[0]);
    expect(stateful.created).toHaveLength(1);
  });

  it("blocks Save retry while fresh routineList reconciliation is pending and ignores unrelated routines with identical fields but missing/different createId", async () => {
    let resolveList: (value: { shop: string | null; routines: RoutineRow[] }) => void = () => {};
    const seen: NewRoutine[] = [];
    // Two brand-new unrelated routines with the EXACT same name, action, member, trigger, and timeZone as our draft,
    // one with no createId and one with a different createId. Neither may ever be matched!
    const unrelatedNoId = ROW({ id: "rt-unrelated-no-cid", name: "Write a weekly studio update." });
    const unrelatedOtherId = ROW({
      id: "rt-unrelated-other-cid",
      name: "Write a weekly studio update.",
      createId: "some-other-cid-99",
    });
    const actions: RoutineDraftActions = {
      routineCreate: vi.fn(async (_shop, params) => {
        seen.push(params);
        if (seen.length === 1) throw new OpError("unavailable", t("rt.change.noReply"));
        return { routine: ROW({ id: "rt-new-draft", name: params.name, createId: params.createId }) };
      }),
      routineResume: vi.fn(async () => ({ routine: ROW({ id: "rt-new-draft", enabled: true, pausedReason: null }) })),
      routineList: vi.fn(
        () =>
          new Promise<{ shop: string | null; routines: RoutineRow[] }>((resolve) => {
            resolveList = resolve;
          }),
      ),
    };

    render({ actions, newCreateId: () => "cid-exact-1" });
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });

    // While routineList({ fresh: true }) is unresolved, Save MUST stay disabled and refuse clicks/form submits.
    expect(actions.routineList).toHaveBeenCalledWith({ fresh: true });
    expect(q<HTMLButtonElement>("routine-draft-save")!.disabled).toBe(true);
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.draft.saveChecking"));
    await act(async () => {
      q("routine-draft-save")!.click();
      q<HTMLFormElement>("routine-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(seen).toHaveLength(1);

    // Resolving routineList with unrelated routines sharing identical fields MUST NOT reconcile; pendingDraftSaves stays
    // retained and Save unlocks to retry with the original createId.
    await act(async () => {
      resolveList({ shop: "shop-a", routines: [unrelatedNoId, unrelatedOtherId] });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(q("routine-draft-confirm")).toBeNull();
    expect(q<HTMLButtonElement>("routine-draft-save")!.disabled).toBe(false);
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.draft.saveUnknown"));
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[1]!.createId).toBe("cid-exact-1");
    expect(q("routine-draft-confirm")).not.toBeNull();
  });

  it("keeps Save disabled when fresh routineList fails, offers Check again, and reconciles strictly by exact createId (preserving enabled state)", async () => {
    let failList = true;
    const unrelatedSameFields = ROW({ id: "rt-unrelated-same", name: "Write a weekly studio update." });
    const exactMatch = ROW({
      id: "rt-server-committed-1",
      name: "Write a weekly studio update.",
      enabled: true,
      pausedReason: null,
      next: Math.floor((NOW + 3600_000) / 1000),
      createId: "cid-reconcile-exact",
    });
    const onSaved = vi.fn();
    const onTurnedOn = vi.fn();
    const actions: RoutineDraftActions = {
      routineCreate: vi.fn(async () => {
        throw new OpError("offline", t("rt.offline"));
      }),
      routineResume: vi.fn(async () => ({ routine: exactMatch })),
      routineList: vi.fn(async () => {
        if (failList) throw new OpError("unavailable", "list down");
        return { shop: "shop-a", routines: [unrelatedSameFields, exactMatch] };
      }),
    };

    const { props } = render({ actions, newCreateId: () => "cid-reconcile-exact", onSaved, onTurnedOn });
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Fresh read failed: Save stays blocked, Check again appears with honest error.
    expect(q<HTMLButtonElement>("routine-draft-save")!.disabled).toBe(true);
    expect(q("routine-draft-check-again")).not.toBeNull();
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.draft.saveCheckFailed"));
    await act(async () => {
      q("routine-draft-save")!.click();
      q<HTMLFormElement>("routine-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(actions.routineCreate).toHaveBeenCalledTimes(1);

    // Pressing Check again once routineList recovers matches exact createId (ignoring unrelatedSameFields),
    // reflects its actual enabled: true state, clears pendingDraftSaves, and never calls routineCreate again.
    failList = false;
    await act(async () => {
      q("routine-draft-check-again")!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(actions.routineCreate).toHaveBeenCalledTimes(1);
    expect(actions.routineList).toHaveBeenCalledTimes(2);
    expect(q("routine-draft-active")).not.toBeNull();
    expect(q("routine-draft-confirm")).toBeNull();
    expect(q("routine-draft-check-again")).toBeNull();
    expect(onSaved).toHaveBeenCalledWith(exactMatch);
    expect(onTurnedOn).toHaveBeenCalledWith(exactMatch);

    // Reopening the panel confirms pendingDraftSaves was cleared (fields are editable again, not stuck locked).
    act(() => root.render(null));
    act(() => root.render(<RoutineDraftPanel {...props} />));
    expect(q<HTMLInputElement>("routine-draft-name")!.disabled).toBe(false);
  });

  it("derives active state directly from res.routine.enabled when a create replay returns an already-enabled routine", async () => {
    const onSaved = vi.fn();
    const onTurnedOn = vi.fn();
    const { actions } = makeStatefulActions({
      routineCreate: vi.fn(async () => ({
        routine: ROW({ enabled: true, pausedReason: null, next: Math.floor((NOW + 3600_000) / 1000) }),
      })),
    });
    render({ actions, onSaved, onTurnedOn });
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    expect(q("routine-draft-active")).not.toBeNull();
    expect(q("routine-draft-confirm")).toBeNull();
    expect(q("routine-draft-turn-on")).toBeNull();
    expect(q("routine-draft-promise")).toBeNull();
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.draft.turnedOn"));
    expect(document.activeElement).toBe(q("routine-draft-open-automations"));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onTurnedOn).toHaveBeenCalledTimes(1);
  });

  it("reconciles unknown activation outcomes via fresh routineList (enabled, confirmed paused, and failed read) while keeping confirmed refusals retryable", async () => {
    const draftRow = ROW({ id: "rt-rec-1", enabled: false, pausedReason: "draft" });
    const activeRow = ROW({ id: "rt-rec-1", enabled: true, pausedReason: null, next: Math.floor((NOW + 3600_000) / 1000) });

    // Outcome 1: resume reply lost (`unavailable`), fresh list shows routine is enabled -> turns on cleanly.
    const onTurnedOn = vi.fn();
    const actions1 = makeStatefulActions({
      routineCreate: vi.fn(async () => ({ routine: draftRow })),
      routineResume: vi.fn(async () => {
        throw new OpError("unavailable", t("rt.change.noReply"));
      }),
      routineList: vi.fn(async () => ({ shop: "shop-a", routines: [activeRow] })),
    }).actions;
    render({ actions: actions1, onTurnedOn });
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
      await Promise.resolve();
    });
    expect(actions1.routineList).toHaveBeenCalledWith({ fresh: true });
    expect(q("routine-draft-active")).not.toBeNull();
    expect(q("routine-draft-promise")).toBeNull();
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.draft.turnedOn"));
    expect(onTurnedOn).toHaveBeenCalledWith(activeRow);

    // Outcome 2: resume reply lost (`offline`), fresh list confirms still paused -> retryable error, Turn it on stays usable.
    act(() => root.render(null));
    const actions2 = makeStatefulActions({
      routineCreate: vi.fn(async () => ({ routine: draftRow })),
      routineResume: vi.fn(async () => {
        throw new OpError("offline", t("rt.offline"));
      }),
      routineList: vi.fn(async () => ({ shop: "shop-a", routines: [draftRow] })),
    }).actions;
    render({ actions: actions2 });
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
      await Promise.resolve();
    });
    expect(q("routine-draft-confirm")).not.toBeNull();
    expect(q<HTMLButtonElement>("routine-draft-turn-on")!.disabled).toBe(false);
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.draft.turnOnStillOff"));

    // Outcome 3: resume reply lost AND fresh read also fails -> drops inactive promise, shows explicit unknown state,
    // does NOT blindly re-enable Turn it on, and Check status reconciles once the read recovers.
    act(() => root.render(null));
    let listShouldFail = true;
    const actions3 = makeStatefulActions({
      routineCreate: vi.fn(async () => ({ routine: draftRow })),
      routineResume: vi.fn(async () => {
        throw new OpError("unavailable", t("rt.change.noReply"));
      }),
      routineList: vi.fn(async () => {
        if (listShouldFail) throw new OpError("unavailable", "down");
        return { shop: "shop-a", routines: [activeRow] };
      }),
    }).actions;
    render({ actions: actions3 });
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
      await Promise.resolve();
    });
    expect(q("routine-draft-unknown")).not.toBeNull();
    expect(q("routine-draft-promise")).toBeNull();
    expect(q("routine-draft-turn-on")).toBeNull();
    expect(q("routine-draft-stage-tag")?.textContent).toBe(t("routines.draft.tagUnknown"));
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.draft.turnOnUnknown"));

    listShouldFail = false;
    await act(async () => {
      q("routine-draft-check-status")!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(q("routine-draft-active")).not.toBeNull();
    expect(q("routine-draft-status")?.textContent).toBe(t("routines.draft.turnedOn"));

    // Confirmed refusal (`clock_unavailable`): preserves normal retryable Draft + Turn it on without fresh list.
    act(() => root.render(null));
    const actions4 = makeStatefulActions({
      routineCreate: vi.fn(async () => ({ routine: draftRow })),
      routineResume: vi.fn(async () => {
        throw new OpError("clock_unavailable", "Clock unavailable");
      }),
    }).actions;
    render({ actions: actions4 });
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
    expect(actions4.routineList).not.toHaveBeenCalled();
    expect(q("routine-draft-confirm")).not.toBeNull();
    expect(q<HTMLButtonElement>("routine-draft-turn-on")!.disabled).toBe(false);
    expect(q("routine-draft-status")?.textContent).toBe("Clock unavailable");
  });

  it("reflects effective night-reply authority on the confirmation checkbox if a saved draft carries a standing nightReplies allowance", async () => {
    const { actions } = makeStatefulActions({
      routineCreate: vi.fn(async () => ({
        routine: ROW({
          action: "reply",
          asksFirst: true,
          member: "nam",
          nightReplies: { from: "22:00", to: "08:00", timeZone: "Asia/Bangkok", since: 1700000000 },
          nightRepliesAllowable: true,
        }),
      })),
    });
    render({
      actions,
      job: { ...BASE_JOB, bot: "nam", goal: "Reply to late customer messages", again: "Every day from 22:00 to 08:00" },
    });
    setSelect(q<HTMLSelectElement>("routine-kind")!, "reply");
    setSelect(q<HTMLSelectElement>("routine-draft-member")!, "nam");
    await act(async () => {
      q("routine-draft-save")!.click();
      await Promise.resolve();
    });
    const expectedNightLine = t("routines.night.isOn", { from: "22:00", to: "08:00" });
    expect(q("routine-draft-preview-asks")?.textContent).toBe(expectedNightLine);
    expect(q("routine-draft-confirm")?.textContent).toContain(expectedNightLine);
    expect(q("routine-draft-confirm")?.textContent).not.toContain(t("routines.draft.previewAsksYes"));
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
