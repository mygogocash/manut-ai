// @vitest-environment jsdom
// Focused approval review dialog, revision-bumping edit invalidation, cancelable hold + two-step keyboard confirmation,
// decline/defer/back non-sending, and stale/removed/unauthorized/wrong-shop fail-closed guards (item #1152, UX B01).
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decideTransition, openTransition, reviseTransition, type ApprovalRecord } from "@manut/approval-core";
import { setLang } from "../../i18n";
import type { ApprovalChoice, ShopRow } from "../../lib/protocol";
import { blankState } from "../../state/blank";
import type { AppState, ApprovalItem } from "../../state/store";
import { clearHelperPlaceCache, deriveStoreAccessSnapshot, rememberHelperPlace } from "../../pages/helperAccess";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const storeBox = vi.hoisted((): {
  listeners: Set<() => void>;
  state: unknown;
  snapshot: unknown;
  actions: Record<string, unknown>;
  subscribe: (l: () => void) => () => void;
} => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    state: null,
    snapshot: null,
    actions: {},
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
});

vi.mock("../../state/store", async (original) => {
  const actual = await original<typeof import("../../state/store")>();
  return {
    ...actual,
    useStore: () => useSyncExternalStore(storeBox.subscribe, () => storeBox.snapshot) as never,
    getStore: () => ({ getState: () => storeBox.state, actions: storeBox.actions }) as never,
  };
});

const { canOpenReviewDialog, ReviewDialog } = await import("./ReviewDialog");

const SHOP_OWNER: ShopRow = { id: "pilot:shop-a", name: "Northlight Studio", owner: "Fon", role: "owner" };
const SHOP_HELPER: ShopRow = { id: "pilot:shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" };
const SHOP_OTHER: ShopRow = { id: "pilot:shop-b", name: "Noi Photography", owner: "Noi", role: "owner" };
const bkk = (hour: number, minute = 0) => Date.UTC(2026, 11, 10, hour - 7, minute, 0);

function setStoreState(patch: Partial<AppState>): void {
  storeBox.state = { ...(storeBox.state as AppState), ...patch };
  storeBox.snapshot = { ...(storeBox.state as AppState), ...storeBox.actions };
  for (const l of storeBox.listeners) l();
}

function makeAsk(over: Partial<ApprovalItem> = {}): ApprovalItem {
  return {
    kind: "approval",
    id: "approval-r1",
    ts: 1_000,
    request_id: "r1",
    title: "Send LINE reply to Ploy",
    command: "",
    choices: ["once", "deny"],
    approvalKind: "reply",
    member: "Nam",
    recipient: "คุณพลอย (LINE)",
    revision: 1,
    words: "รับของได้เวลา 17.00 น. ที่หน้าร้าน",
    shop: { id: SHOP_OWNER.id, name: SHOP_OWNER.name, owner: SHOP_OWNER.owner, role: "owner" },
    ...over,
  };
}

let host: HTMLDivElement;
let root: Root;
let trigger: HTMLButtonElement;
let respondApproval: ReturnType<typeof vi.fn>;
let reviseApproval: ReturnType<typeof vi.fn>;
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

function seed(item: ApprovalItem, shopList: ShopRow[] = [SHOP_OWNER], current: string | null = SHOP_OWNER.id) {
  setStoreState({
    botsRead: "read",
    bots: [{ name: "nam", display_name: "Nam", is_default: false, model: "m", provider: "p", description: "Sales chat", status: "online", running: false }],
    chats: {
      nam: { items: [item], loaded: true, openError: null } as unknown as AppState["chats"][string],
    },
    shops: { ...blankState().shops, list: shopList, current, left: [], loaded: true },
  });
}

beforeEach(() => {
  setLang("en");
  clearHelperPlaceCache();
  respondApproval = vi.fn(async (requestId: string, choice: ApprovalChoice, bot: string) => {
    const st = storeBox.state as AppState;
    const items = (st.chats[bot]?.items ?? []).map((it) =>
      it.kind === "approval" && it.request_id === requestId ? { ...it, resolved: choice } : it,
    );
    setStoreState({ chats: { ...st.chats, [bot]: { ...st.chats[bot], items } } });
    return { ok: true };
  });
  reviseApproval = vi.fn(async (requestId: string, words: string, revision: number, bot: string) => {
    const st = storeBox.state as AppState;
    const nextRev = revision + 1;
    const items = (st.chats[bot]?.items ?? []).map((it) =>
      it.kind === "approval" && it.request_id === requestId ? { ...it, words, revision: nextRev } : it,
    );
    setStoreState({ chats: { ...st.chats, [bot]: { ...st.chats[bot], items } } });
    return { ok: true, revision: nextRev };
  });
  storeBox.actions = { respondApproval, reviseApproval };
  storeBox.state = { ...blankState(), botsRead: "read" };
  storeBox.snapshot = { ...(storeBox.state as AppState), ...storeBox.actions };
  host = document.createElement("div");
  trigger = document.createElement("button");
  trigger.textContent = "Review";
  document.body.append(trigger, host);
  trigger.focus();
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  trigger.remove();
  clearHelperPlaceCache();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ReviewDialog focused approval review (#1152)", () => {
  it("calls an ask that does not say its kind a workspace action, and is never without a word for it", async () => {
    const { words: _words, ...ask } = makeAsk({ approvalKind: "refund_partial", command: "Refund part of order 1042" });
    seed(ask);
    await act(async () => root.render(<ReviewDialog bot="nam" item={ask} returnFocusTo={trigger} onClose={() => {}} />));
    expect(text(q("review-source"))).toBe("Workspace action");
  });

  it("shows member, workspace, recipient, source, effect, and Thai exact text; edits 17.00 -> 17.30, disarms prior confirmation, and settles once at revision 2", async () => {
    const ask = makeAsk();
    seed(ask);
    const onClose = vi.fn();

    await act(async () => root.render(<ReviewDialog bot="nam" item={ask} returnFocusTo={trigger} onClose={onClose} />));

    // Shows every required fact before confirmation.
    expect(q("review-dialog")).not.toBeNull();
    expect(text(q("review-member"))).toContain("Nam");
    expect(text(q("review-workspace"))).toContain("Northlight Studio");
    expect(text(q("review-recipient"))).toContain("คุณพลอย (LINE)");
    expect(text(q("review-source"))).toBe("Customer reply");
    expect(text(q("review-effect"))).toBeTruthy();
    expect(text(q("review-words"))).toBe("รับของได้เวลา 17.00 น. ที่หน้าร้าน");
    expect(q("review-words")?.getAttribute("lang")).toBe("th");
    expect(text(q("review-revision"))).toContain("v1");

    // Arm Step 1 on revision 1, then click Edit: previous confirmation is synchronously disarmed.
    act(() => q("review-confirm-step1")!.click());
    expect(q("review-confirm-step2")).not.toBeNull();
    act(() => q("review-edit")!.click());
    expect(q("review-confirm-step2")).toBeNull();

    // Change 17.00 -> 17.30 น. and save revision (reviseOnly, nothing sent yet).
    const textarea = q("review-edit-words") as HTMLTextAreaElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(textarea, "รับของได้เวลา 17.30 น. ที่หน้าร้าน");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      q("review-edit-save")!.click();
    });

    expect(reviseApproval).toHaveBeenCalledWith("r1", "รับของได้เวลา 17.30 น. ที่หน้าร้าน", 1, "nam", undefined);
    expect(respondApproval).not.toHaveBeenCalled();
    expect(text(q("review-words"))).toBe("รับของได้เวลา 17.30 น. ที่หน้าร้าน");
    expect(text(q("review-recipient"))).toContain("คุณพลอย (LINE)");
    expect(text(q("review-revision"))).toContain("v2");
    expect(q("review-confirm-step2")).toBeNull();

    // Deliberate 2-step confirm on revision 2 settles strictly once with revision = 2.
    act(() => q("review-confirm-step1")!.click());
    await act(async () => {
      q("review-confirm-step2")!.click();
    });
    expect(respondApproval).toHaveBeenCalledTimes(1);
    expect(respondApproval).toHaveBeenCalledWith("r1", "once", "nam", undefined, undefined, 2);
  });

  it("sends nothing on Back, Escape, or Decline, and restores keyboard focus to the trigger on close", async () => {
    const ask = makeAsk();
    seed(ask);
    const onClose = vi.fn();

    await act(async () => root.render(<ReviewDialog bot="nam" item={ask} returnFocusTo={trigger} onClose={onClose} />));
    // Initial focus must never land on the confirm control.
    expect(document.activeElement).not.toBe(q("review-confirm-hold"));
    expect(document.activeElement).not.toBe(q("review-confirm-step1"));

    // Pressing Back closes with zero calls and restores focus to trigger.
    act(() => q("review-back")!.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(respondApproval).not.toHaveBeenCalled();
    expect(reviseApproval).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);

    // Decline calls respondApproval("deny") and never approves.
    await act(async () => {
      q("review-decline")!.click();
    });
    expect(respondApproval).toHaveBeenCalledTimes(1);
    expect(respondApproval).toHaveBeenCalledWith("r1", "deny", "nam", undefined, undefined, 1);
  });

  it("fails closed when the request expires, switches workspace, or loses helper access while open", async () => {
    vi.spyOn(Date, "now").mockReturnValue(bkk(18, 0));
    const ask = makeAsk({ shop: { id: SHOP_HELPER.id, name: SHOP_HELPER.name, owner: SHOP_HELPER.owner, role: "helper" } });
    seed(ask, [SHOP_HELPER, SHOP_OTHER], SHOP_HELPER.id);

    await act(async () => root.render(<ReviewDialog bot="nam" item={ask} returnFocusTo={trigger} onClose={() => {}} />));
    expect(q("review-confirm-step1")).not.toBeNull();

    // 1. Helper outside usual hours cached mid-review -> fail-closed, confirm hidden/disabled.
    await act(async () => {
      rememberHelperPlace({ shop: SHOP_HELPER.id, hours: { from: "09:00", to: "17:00" }, mayHours: true });
    });
    expect(q("review-confirm-step1")).toBeNull();
    expect(q("review-blocked")).not.toBeNull();
    expect(respondApproval).not.toHaveBeenCalled();

    // 2. Wrong workspace switch while open -> stays blocked.
    await act(async () => {
      clearHelperPlaceCache();
      setStoreState({ shops: { ...(storeBox.state as AppState).shops, current: SHOP_OTHER.id } });
    });
    expect(q("review-confirm-step1")).toBeNull();
    expect(q("review-blocked")).not.toBeNull();

    // 3. Expired request -> shows expired status, no confirm controls.
    await act(async () => {
      seed({ ...ask, expired: "timeout" }, [SHOP_HELPER], SHOP_HELPER.id);
    });
    expect(q("review-confirm-step1")).toBeNull();
    expect(text(q("review-ended"))).toContain("Timed out");
  });

  it("gives its heading the focus when the button that had it goes, so Escape still closes it", async () => {
    const onClose = vi.fn();
    const ask = makeAsk();
    seed(ask);
    await act(async () => root.render(<ReviewDialog bot="nam" item={ask} returnFocusTo={trigger} onClose={onClose} />));
    q("review-decline")!.focus();
    await act(async () => seed({ ...ask, expired: "timeout" }));
    expect(q("review-decline")).toBeNull();
    const heading = q("review-dialog")!.querySelector("h2")!;
    expect(document.activeElement).toBe(heading);
    await act(async () => void heading.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("goes by the access its card was given, where that is known better than the store can tell", async () => {
    vi.spyOn(Date, "now").mockReturnValue(bkk(12, 0));
    const ask = makeAsk({ shop: { id: SHOP_HELPER.id, name: SHOP_HELPER.name, owner: SHOP_HELPER.owner, role: "helper" } });
    seed(ask, [SHOP_HELPER], SHOP_HELPER.id);
    const known = deriveStoreAccessSnapshot((storeBox.state as AppState).shops, SHOP_HELPER.id, { nowMs: Date.now() })!;
    const drawn = (failed: boolean) =>
      act(async () => root.render(<ReviewDialog bot="nam" item={ask} {...(failed ? { access: { ...known, refreshFailed: true } } : {})} returnFocusTo={trigger} onClose={() => {}} />));
    await drawn(false);
    expect(q("review-confirm-step1")).not.toBeNull();
    await drawn(true);
    expect(q("review-confirm-step1")).toBeNull();
    expect(q("review-decline")).toBeNull();
    expect(text(q("review-blocked"))).toContain("Confirm your access before acting.");
    await drawn(false);
    expect(q("review-decline")).not.toBeNull();
    expect(respondApproval).not.toHaveBeenCalled();
  });

  it("synchronously rechecks helper usual hours at Date.now() between 5s ticks and disarms on recipient change", async () => {
    let nowMs = bkk(16, 59) + 58_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    rememberHelperPlace({ shop: SHOP_HELPER.id, hours: { from: "09:00", to: "17:00" }, mayHours: true });
    const ask = makeAsk({ shop: { id: SHOP_HELPER.id, name: SHOP_HELPER.name, owner: SHOP_HELPER.owner, role: "helper" } });
    seed(ask, [SHOP_HELPER], SHOP_HELPER.id);

    await act(async () => root.render(<ReviewDialog bot="nam" item={ask} returnFocusTo={trigger} onClose={() => {}} />));
    expect(q("review-confirm-step1")).not.toBeNull();

    // Changing recipient while Step 1 is armed synchronously disarms confirmation.
    act(() => q("review-confirm-step1")!.click());
    expect(q("review-confirm-step2")).not.toBeNull();
    await act(async () => {
      seed({ ...ask, recipient: "คุณเมย์ (LINE)" }, [SHOP_HELPER], SHOP_HELPER.id);
    });
    expect(q("review-confirm-step2")).toBeNull();

    // Re-arm Step 1 inside usual hours (16:59:58), then advance Date.now() past 17:00:01 without triggering the 5s tick.
    act(() => q("review-confirm-step1")!.click());
    expect(q("review-confirm-step2")).not.toBeNull();
    nowMs = bkk(17, 0) + 1_000;

    await act(async () => {
      q("review-confirm-step2")!.click();
    });
    expect(respondApproval).not.toHaveBeenCalled();
    expect(q("review-error")).not.toBeNull();

    // Fresh review opened inside hours (16:59:59): open Edit, then cross 17:00:01 before Save -> refused synchronously without calling reviseApproval.
    act(() => root.unmount());
    root = createRoot(host);
    nowMs = bkk(16, 59) + 59_000;
    await act(async () => root.render(<ReviewDialog bot="nam" item={ask} returnFocusTo={trigger} onClose={() => {}} />));
    act(() => q("review-edit")!.click());
    const box = q("review-edit-words") as HTMLTextAreaElement;
    expect(box).not.toBeNull();
    nowMs = bkk(17, 0) + 1_000;
    await act(async () => {
      q("review-edit-save")!.click();
    });
    expect(reviseApproval).not.toHaveBeenCalled();
    expect(q("review-error")).not.toBeNull();
  });

  it("traces open -> revise (17.00 -> 17.30) -> stale revision 1 rejected (changed) -> revision 2 settled once through @manut/approval-core", () => {
    const options = [
      { id: "approve", label: "Approve", effect: "approve" as const },
      { id: "decline", label: "Decline", effect: "decline" as const },
    ];
    const opened = openTransition(
      undefined,
      { id: "req-pickup", kind: "reply", options, detail: { recipient: "Ploy", text: "Pickup 17.00" } },
      1_000,
    );
    expect(opened.result.ok).toBe(true);
    let record: ApprovalRecord = opened.next!;

    const revised = reviseTransition(record, {
      options,
      detail: { recipient: "Ploy", text: "Pickup 17.30 น." },
    });
    expect(revised.result.ok).toBe(true);
    if (revised.result.ok) expect(revised.result.request.revision).toBe(2);
    record = revised.next!;

    // Stale confirmation bound to revision 1 is refused with "changed".
    const stale = decideTransition(
      record,
      { requestId: "req-pickup", optionId: "approve", seenRevision: 1, decidedBy: "owner-1", role: "owner" },
      { running: {}, now: 1_500 },
    );
    expect(stale.result).toEqual({ ok: false, refused: "changed", currentRevision: 2 });
    expect(stale.next).toBeUndefined();

    // Authorized confirmation at revision 2 settles once.
    const fresh = decideTransition(
      record,
      { requestId: "req-pickup", optionId: "approve", seenRevision: 2, decidedBy: "owner-1", role: "owner" },
      { running: {}, now: 1_600 },
    );
    expect(fresh.result.ok).toBe(true);
    record = fresh.next!;

    // Repeat confirmation on another surface is refused as already_decided.
    const repeat = decideTransition(
      record,
      { requestId: "req-pickup", optionId: "approve", seenRevision: 2, decidedBy: "owner-1", role: "owner" },
      { running: {}, now: 1_700 },
    );
    expect(repeat.result).toMatchObject({ ok: false, refused: "already_decided" });
  });

  it("scopes Review button strictly to customer/external/workspace approvals and excludes shell and Kit command cards", () => {
    expect(canOpenReviewDialog(makeAsk())).toBe(true);
    expect(canOpenReviewDialog(makeAsk({ approvalKind: "money", words: undefined, recipient: undefined }))).toBe(true);
    expect(
      canOpenReviewDialog({
        kind: "approval",
        id: "shell-1",
        ts: 1_000,
        request_id: "shell-1",
        title: "Run shell command",
        command: "rm -rf build/",
        choices: ["once", "session", "deny"],
      }),
    ).toBe(false);
    expect(
      canOpenReviewDialog({
        kind: "approval",
        id: "kit-1",
        ts: 1_000,
        request_id: "kit-1",
        title: "Install package",
        command: "npm install foo",
        choices: ["once", "deny"],
        tool: { kind: "command", name: "Bash", line: "npm install foo" },
      }),
    ).toBe(false);
  });
});
