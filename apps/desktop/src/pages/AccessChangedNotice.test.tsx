// @vitest-environment jsdom
// AccessChangedNotice, ChangeEditor access revocation/hours/failed-refresh cancellation and focus return,
// and NeedsView restricted-helper presentation (item #1134, UX U06).
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang } from "../i18n";
import type { Bot, ShopLeft, ShopRow } from "../lib/protocol";
import { blankState } from "../state/blank";
import type { AppState, ApprovalItem } from "../state/store";
import * as respondMod from "../chat/cards/respond";
import { AccessChangedNotice } from "./AccessChangedNotice";
import { buildAccessSnapshot, cachedHelperPlace, clearHelperPlaceCache, detectAccessTransition, rememberHelperPlace, type HelperAccessSnapshot } from "./helperAccess";

type PendingReq = { op: string; params: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const runtimeFixture = vi.hoisted(() => ({
  kind: "mock" as "mock" | "http" | "websocket",
  pending: [] as unknown[],
}));

const storeBox = vi.hoisted((): {
  listeners: Set<() => void>;
  state: unknown;
  snapshot: unknown;
  actions: Record<string, unknown>;
  resumed: Promise<void>;
  subscribe: (l: () => void) => () => void;
} => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    state: null,
    snapshot: null,
    actions: {},
    resumed: Promise.resolve(),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
});

vi.mock("../state/store", async (original) => {
  const actual = await original<typeof import("../state/store")>();
  return {
    ...actual,
    useStore: () => useSyncExternalStore(storeBox.subscribe, () => storeBox.snapshot) as never,
    getStore: () => ({ getState: () => storeBox.state, subscribe: storeBox.subscribe, actions: storeBox.actions, resumed: storeBox.resumed }) as never,
  };
});
vi.mock("../sessions/sessions", async (original) => ({ ...(await original<typeof import("../sessions/sessions")>()), useSessions: () => ({ list: [], agents: null }) as never }));
vi.mock("../workflows/runner", async (original) => ({ ...(await original<typeof import("../workflows/runner")>()), useWorkflows: () => ({ live: {}, runs: [] }) as never }));
vi.mock("../ui", async (original) => ({ ...(await original<typeof import("../ui")>()), Avatar: () => null }));

vi.mock("../runtime", async (original) => ({
  ...(await original<typeof import("../runtime")>()),
  runtimeKind: () => runtimeFixture.kind,
  createRuntime: () => ({
    status: "open",
    connect: async () => undefined,
    close: () => undefined,
    onAny: () => () => undefined,
    request: (op: string, params?: unknown) =>
      new Promise((resolve, reject) => {
        runtimeFixture.pending.push({ op, params, resolve, reject });
      }),
  }),
}));

const { canChange, ChangeEditor } = await import("../chat/cards/AskChange");
const { NeedsPage, NeedsView } = await import("./NeedsPage");
const { PeopleView, usePeople } = await import("./PeoplePane");
import type { NeedRow } from "./NeedsPage";
import type { PeopleProps } from "./PeoplePane";

function setStoreState(patch: Partial<AppState>): void {
  storeBox.state = { ...(storeBox.state as AppState), ...patch };
  storeBox.snapshot = { ...(storeBox.state as AppState), ...storeBox.actions };
  for (const l of storeBox.listeners) l();
}

const takeReq = (op: string): PendingReq => {
  const list = runtimeFixture.pending as PendingReq[];
  const idx = list.findIndex((p) => p.op === op);
  if (idx < 0) throw new Error(`No pending runtime request for ${op}`);
  return list.splice(idx, 1)[0];
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHOP_A: ShopRow = { id: "pilot:shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" };
const OWNER_A: ShopRow = { id: "pilot:shop-a", name: "Northlight Studio", owner: "Fon", role: "owner" };
const bkk = (hour: number, minute = 0) => Date.UTC(2026, 11, 10, hour - 7, minute, 0);

function ask(over: Partial<ApprovalItem> = {}): ApprovalItem {
  return {
    kind: "approval",
    id: "approval-r1",
    ts: 1_000,
    request_id: "r1",
    title: "Reply to customer",
    command: "",
    choices: ["once", "deny"],
    approvalKind: "reply",
    revision: 1,
    words: "Your order ships tomorrow.",
    shop: { id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, role: "helper" },
    ...over,
  };
}

let host: HTMLDivElement;
let root: Root;
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

beforeEach(() => {
  setLang("en");
  clearHelperPlaceCache();
  runtimeFixture.kind = "mock";
  runtimeFixture.pending.length = 0;
  storeBox.actions = {
    jumpToAsk: vi.fn(),
    openSession: vi.fn(),
    openPage: vi.fn(),
    switchShop: vi.fn(),
    rereadAsks: vi.fn(async () => true),
  };
  storeBox.resumed = Promise.resolve();
  storeBox.state = { ...blankState(), botsRead: "read" };
  storeBox.snapshot = { ...(storeBox.state as AppState), ...storeBox.actions };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearHelperPlaceCache();
  vi.restoreAllMocks();
});

describe("AccessChangedNotice", () => {
  it("renders honest failed refresh with Retry without ever claiming removal, across all locales", async () => {
    const onRetry = vi.fn();
    for (const lang of LANGS) {
      setLang(lang);
      await act(async () => root.render(<AccessChangedNotice transition={null} refreshFailed onRetry={onRetry} />));
      const banner = q("access-refresh-failed");
      expect(banner, lang).not.toBeNull();
      expect(text(banner), lang).not.toMatch(/people\.|\{/);
      if (lang === "en") {
        expect(text(banner)).toContain("Couldn't check your workspace access");
        expect(text(banner)).not.toContain("no longer help");
      }
      expect(q("access-changed-notice")).toBeNull();
    }
    setLang("en");
    await act(async () => root.render(<AccessChangedNotice transition={null} refreshFailed onRetry={onRetry} />));
    act(() => q("access-refresh-retry")!.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders access-changed notice with safe return action for removal, role reduction, and outside hours", async () => {
    const onReturn = vi.fn();
    const before = buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true }, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });
    const after = buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true }, nowMs: bkk(18, 0), timeZone: "Asia/Bangkok" });
    const tr = detectAccessTransition(before, after)!;
    await act(async () => root.render(<AccessChangedNotice transition={tr} returnLabel="Go to Needs you" onReturn={onReturn} />));
    expect(q("access-changed-notice")).not.toBeNull();
    expect(text(q("access-changed-notice"))).toContain("09:00");
    expect(text(q("access-changed-notice"))).toContain("17:00");
    act(() => q("access-changed-return")!.click());
    expect(onReturn).toHaveBeenCalledTimes(1);
  });
});

describe("ChangeEditor access-change cancellation and fail-closed submit guard", () => {
  const helperIn = (): HelperAccessSnapshot =>
    buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true }, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });

  it("cancels unauthorized pending edits, dismisses the edit form, moves focus safely, and sends nothing on hours boundary or removal", async () => {
    const settleSpy = vi.spyOn(respondMod, "changeAndSettle").mockResolvedValue({ kind: "accepted", choice: "once" });
    const setDraft = vi.fn();
    const onClose = vi.fn();
    const item = ask({ approvalKind: "reply" });

    // Open ChangeEditor while inside usual hours.
    await act(async () =>
      root.render(<ChangeEditor bot="nam" item={item} draft="Edited reply draft" setDraft={setDraft} access={helperIn()} onClose={onClose} />),
    );
    expect(q("card-change-words")).not.toBeNull();
    expect(document.activeElement).toBe(q("card-change-words"));

    // Cross the hours boundary (17:00 Bangkok -> outside 09:00..17:00).
    const outside = buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true }, nowMs: bkk(17, 0), timeZone: "Asia/Bangkok" });
    await act(async () =>
      root.render(<ChangeEditor bot="nam" item={item} draft="Edited reply draft" setDraft={setDraft} access={outside} onClose={onClose} />),
    );
    expect(setDraft).toHaveBeenCalledWith("");
    expect(q("card-change-words")).toBeNull();
    expect(q("card-change-save")).toBeNull();
    expect(q("card-change-revoked")).not.toBeNull();
    expect(text(q("card-change-revoked"))).toContain("09:00");
    expect(document.activeElement).toBe(q("access-changed-return"));
    expect(settleSpy).not.toHaveBeenCalled();

    // Closing the notice invokes onClose cleanly.
    act(() => q("access-changed-return")!.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("dismisses an open owner-only money edit immediately on role reduction and notifies onAccessRevoked", async () => {
    const settleSpy = vi.spyOn(respondMod, "changeAndSettle").mockResolvedValue({ kind: "accepted", choice: "once" });
    const setDraft = vi.fn();
    const onClose = vi.fn();
    const onRevoked = vi.fn();
    const moneyAsk = ask({ approvalKind: "money", shop: { id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, role: "owner" } });
    const ownerSnap = buildAccessSnapshot({ shop: SHOP_A.id, row: OWNER_A, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });

    await act(async () =>
      root.render(
        <ChangeEditor bot="ton" item={moneyAsk} draft="Refund 500 THB" setDraft={setDraft} access={ownerSnap} onAccessRevoked={onRevoked} onClose={onClose} />,
      ),
    );
    expect(q("card-change-save")?.hasAttribute("disabled")).toBe(false);

    // Role reduced from owner to helper: money approval is no longer permitted by approval-core mayDecide.
    await act(async () =>
      root.render(
        <ChangeEditor bot="ton" item={moneyAsk} draft="Refund 500 THB" setDraft={setDraft} access={helperIn()} onAccessRevoked={onRevoked} onClose={onClose} />,
      ),
    );
    expect(setDraft).toHaveBeenCalledWith("");
    expect(onRevoked).toHaveBeenCalledWith("role_not_permitted");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(settleSpy).not.toHaveBeenCalled();
  });

  it("blocks stale submits honestly on failed refresh without claiming removal or wiping the draft", async () => {
    const settleSpy = vi.spyOn(respondMod, "changeAndSettle").mockResolvedValue({ kind: "accepted", choice: "once" });
    const setDraft = vi.fn();
    const onRetryAccess = vi.fn();
    const item = ask({ approvalKind: "reply" });
    const failed = buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, refreshFailed: true });

    await act(async () =>
      root.render(
        <ChangeEditor bot="nam" item={item} draft="Reply text" setDraft={setDraft} access={failed} onRetryAccess={onRetryAccess} onClose={() => {}} />,
      ),
    );
    expect(q("access-refresh-failed")).not.toBeNull();
    expect(text(q("access-refresh-failed"))).not.toContain("no longer help");
    expect(setDraft).not.toHaveBeenCalledWith("");
    const saveBtn = q("card-change-save") as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    // Even forcing form submit directly must never call changeAndSettle.
    await act(async () => {
      q("card-change-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(settleSpy).not.toHaveBeenCalled();
    act(() => q("access-refresh-retry")!.click());
    expect(onRetryAccess).toHaveBeenCalledTimes(1);
  });

  it("dismisses and blocks submit on helper removal", async () => {
    const settleSpy = vi.spyOn(respondMod, "changeAndSettle").mockResolvedValue({ kind: "accepted", choice: "once" });
    const setDraft = vi.fn();
    const left: ShopLeft = { id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, why: "removed", at: null };
    const removed = buildAccessSnapshot({ shop: SHOP_A.id, row: null, left });
    await act(async () =>
      root.render(<ChangeEditor bot="nam" item={ask()} draft="Pending words" setDraft={setDraft} access={removed} onClose={() => {}} />),
    );
    expect(setDraft).toHaveBeenCalledWith("");
    expect(q("card-change-save")).toBeNull();
    expect(q("card-change-revoked")).not.toBeNull();
    expect(text(q("card-change-revoked"))).toContain("Northlight Studio");
    expect(settleSpy).not.toHaveBeenCalled();
  });
});

describe("NeedsView restricted helper actions", () => {
  it("renders restricted rows read-only with no open/look button alongside AccessChangedNotice", async () => {
    const open = vi.fn();
    const rows: NeedRow[] = [
      { key: "nam:r1", who: "Nam", kind: "approval", text: "Reply to customer", age: "2m", face: null, open, restricted: "Outside your usual hours. Read-only." },
    ];
    const before = buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true }, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });
    const after = buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true }, nowMs: bkk(18, 0), timeZone: "Asia/Bangkok" });
    await act(async () =>
      root.render(
        <NeedsView
          rows={rows}
          read="ready"
          access={{ transition: detectAccessTransition(before, after), returnLabel: "Back to home", onReturn: vi.fn() }}
        />,
      ),
    );
    expect(q("access-changed-notice")).not.toBeNull();
    expect(q("needs-restricted")).not.toBeNull();
    expect(text(q("needs-restricted"))).toContain("Outside your usual hours. Read-only.");
    expect(q("needs-open")).toBeNull();
    expect(q("needs-look")).toBeNull();
  });
});

describe("live store and runtime integration (#1134)", () => {
  it("usePeople notifies once on hours grant revocation or removal, stays honest on refresh failure, and leaves owner view untouched", async () => {
    vi.spyOn(Date, "now").mockReturnValue(bkk(10, 0));
    let latest: PeopleProps | null = null;
    const Probe = ({ row }: { row: ShopRow | null }) => {
      latest = usePeople(SHOP_A.id, row, SHOP_A.name);
      return latest ? <PeopleView p={latest} /> : null;
    };

    // Unchanged owner: no access notice at all.
    await act(async () => root.render(<Probe row={OWNER_A} />));
    await act(async () => takeReq("people.list").resolve({ shop: SHOP_A.id, owner: { name: "Fon", devices: 1 }, helpers: [], invites: [], away: null }));
    expect(latest!.access).toBeUndefined();
    expect(q("access-changed-notice")).toBeNull();

    // Same workspace reduced from owner -> helper: notifies once with role_reduced.
    await act(async () => root.render(<Probe row={SHOP_A} />));
    expect(q("access-changed-notice")).not.toBeNull();
    expect(latest!.access?.transition?.kind).toBe("role_reduced");
    await act(async () => takeReq("people.mine").resolve({ shop: SHOP_A.id, hours: { from: "09:00", to: "17:00" }, mayHours: true }));
    expect(cachedHelperPlace(SHOP_A.id)?.mayHours).toBe(true);

    // Helper edits hours, then window refocus fails refresh -> honest error banner, Save/Clear disabled, never claims removal.
    await act(async () => latest!.mine!.onFrom("10:00"));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await act(async () => takeReq("people.mine").reject({ code: "offline", message: "Offline" }));
    expect(q("access-refresh-failed")).not.toBeNull();
    expect(text(q("access-refresh-failed"))).not.toContain("no longer help");
    expect((q("people-mine-save") as HTMLButtonElement).disabled).toBe(true);
    expect((q("people-mine-clear") as HTMLButtonElement).disabled).toBe(true);

    // Retry succeeds with mayHours revoked -> clears dirty input, hides form, notifies once.
    await act(async () => q("access-refresh-retry")!.click());
    await act(async () => takeReq("people.mine").resolve({ shop: SHOP_A.id, hours: null, mayHours: false }));
    expect(q("access-refresh-failed")).toBeNull();
    expect(q("access-changed-notice")).not.toBeNull();
    expect(latest!.access?.transition?.kind).toBe("hours_grant_revoked");
    expect(q("people-mine-form")).toBeNull();
    expect(latest!.mine!.from).toBe("");

    // Duplicate refresh in the same revoked state does not re-notify after dismissal.
    act(() => latest!.access!.onDismiss!());
    expect(q("access-changed-notice")).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await act(async () => takeReq("people.mine").resolve({ shop: SHOP_A.id, hours: null, mayHours: false }));
    expect(q("access-changed-notice")).toBeNull();

    // Removal on next focus notifies once and clears cached helper place.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await act(async () => takeReq("people.mine").reject({ code: "removed", message: "Removed" }));
    expect(q("access-changed-notice")).not.toBeNull();
    expect(latest!.access?.transition?.kind).toBe("removed");
    expect(cachedHelperPlace(SHOP_A.id)).toBeNull();
  });

  it("NeedsPage detects role reduction, removal, and honest refresh failures without affecting unchanged owner views", async () => {
    const moneyAsk = ask({
      id: "approval-money",
      request_id: "money-1",
      title: "Refund 500 THB",
      approvalKind: "money",
      shop: { id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, role: "owner" },
    });
    const replyAsk = ask({
      id: "approval-reply",
      request_id: "reply-1",
      title: "Send reply to customer",
      approvalKind: "reply",
      shop: { id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, role: "helper" },
    });

    const bot: Bot = { name: "nam", display_name: "Nam", is_default: false, model: "m", provider: "p", description: "Customer replies", status: "online", running: false };
    const seedShop = (shops: AppState["shops"]) => {
      setStoreState({
        botsRead: "read",
        bots: [bot],
        ui: { ...(storeBox.state as AppState).ui, roster: ["nam"] },
        chats: {
          nam: { items: [moneyAsk, replyAsk], loaded: true, openError: null } as unknown as AppState["chats"][string],
        },
        shops,
      });
    };

    // Unchanged owner: both approvals actionable, no access notice.
    const shopsOf = (patch: Partial<AppState["shops"]>): AppState["shops"] => ({ ...blankState().shops, ...patch });
    seedShop(shopsOf({ list: [OWNER_A], current: SHOP_A.id, left: [], loaded: true }));
    await act(async () => root.render(<NeedsPage />));
    expect(q("access-changed-notice")).toBeNull();
    expect(q("access-refresh-failed")).toBeNull();
    expect(host.querySelectorAll('[data-testid="needs-open"]')).toHaveLength(2);
    expect(host.querySelectorAll('[data-testid="needs-restricted"]')).toHaveLength(0);

    // Same workspace role reduced owner -> helper: notifies once, money ask restricted, reply ask stays open.
    await act(async () => {
      seedShop(shopsOf({ list: [SHOP_A], current: SHOP_A.id, left: [], loaded: true }));
    });
    expect(q("access-changed-notice")).not.toBeNull();
    expect(host.querySelectorAll('[data-testid="needs-restricted"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-testid="needs-open"]')).toHaveLength(1);

    // Focus refresh fails: shows honest retry banner (never claims removal) and restricts both cards fail-closed.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await act(async () => takeReq("people.mine").reject({ code: "offline", message: "Offline" }));
    expect(q("access-refresh-failed")).not.toBeNull();
    expect(text(q("access-refresh-failed"))).not.toContain("no longer help");
    expect(host.querySelectorAll('[data-testid="needs-restricted"]')).toHaveLength(2);
    expect(host.querySelectorAll('[data-testid="needs-open"]')).toHaveLength(0);

    // Retry subsequently confirms removal -> preserves prior snapshot across failed refresh and transitions cleanly to removed.
    await act(async () => q("access-refresh-retry")!.click());
    await act(async () => takeReq("people.mine").reject({ code: "removed", message: "Removed" }));
    expect(q("access-refresh-failed")).toBeNull();
    expect(q("access-changed-notice")).not.toBeNull();
    expect(text(q("access-changed-notice"))).toContain("Northlight Studio");
    expect(host.querySelectorAll('[data-testid="needs-restricted"]')).toHaveLength(2);
  });

  it("ChangeEditor derives live store removal automatically when access prop is omitted", async () => {
    const settleSpy = vi.spyOn(respondMod, "changeAndSettle").mockResolvedValue({ kind: "accepted", choice: "once" });
    const setDraft = vi.fn();
    setStoreState({
      shops: { ...blankState().shops, list: [SHOP_A], current: SHOP_A.id, left: [], loaded: true },
    });

    await act(async () =>
      root.render(<ChangeEditor bot="nam" item={ask()} draft="Editing reply" setDraft={setDraft} onClose={() => {}} />),
    );
    expect(q("card-change-words")).not.toBeNull();

    // Store updates with removal while ChangeEditor is open.
    await act(async () => {
      setStoreState({
        shops: {
          ...blankState().shops,
          list: [],
          current: SHOP_A.id,
          left: [{ id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, why: "removed", at: 1_700_000_000 }],
          loaded: true,
        },
      });
    });
    expect(setDraft).toHaveBeenCalledWith("");
    expect(q("card-change-words")).toBeNull();
    expect(q("card-change-revoked")).not.toBeNull();
    expect(settleSpy).not.toHaveBeenCalled();
  });

  it("ChangeEditor and canChange honor cachedHelperPlace when access prop is omitted (outside hours blocks and dismisses live)", async () => {
    const settleSpy = vi.spyOn(respondMod, "changeAndSettle").mockResolvedValue({ kind: "accepted", choice: "once" });
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(bkk(10, 0));
    const setDraft = vi.fn();
    const replyAsk = ask({ approvalKind: "reply" });
    setStoreState({
      shops: { ...blankState().shops, list: [SHOP_A], current: SHOP_A.id, left: [], loaded: true },
    });

    // Inside usual hours (10:00 in 09:00..17:00): Change is offered and ChangeEditor stays open.
    rememberHelperPlace({ shop: SHOP_A.id, hours: { from: "09:00", to: "17:00" }, mayHours: true });
    expect(canChange(replyAsk)).toBe(true);
    await act(async () =>
      root.render(<ChangeEditor bot="nam" item={replyAsk} draft="Editing inside hours" setDraft={setDraft} onClose={() => {}} />),
    );
    expect(q("card-change-words")).not.toBeNull();

    // Cached usual hours narrow to 18:00..22:00 (10:00 Bangkok is now outside hours): reactively dismisses and clears draft.
    await act(async () => {
      rememberHelperPlace({ shop: SHOP_A.id, hours: { from: "18:00", to: "22:00" }, mayHours: true });
    });
    expect(canChange(replyAsk)).toBe(false);
    expect(setDraft).toHaveBeenCalledWith("");
    expect(q("card-change-words")).toBeNull();
    expect(q("card-change-save")).toBeNull();
    expect(q("card-change-revoked")).not.toBeNull();
    expect(text(q("card-change-revoked"))).toContain("18:00");
    expect(settleSpy).not.toHaveBeenCalled();

    // Unmount and remount when already outside hours via cachedHelperPlace (18:00 in 09:00..17:00): dismissed immediately.
    act(() => root.unmount());
    nowSpy.mockReturnValue(bkk(18, 0));
    rememberHelperPlace({ shop: SHOP_A.id, hours: { from: "09:00", to: "17:00" }, mayHours: true });
    expect(canChange(replyAsk)).toBe(false);
    setDraft.mockClear();
    root = createRoot(host);
    await act(async () =>
      root.render(<ChangeEditor bot="nam" item={replyAsk} draft="Late edit" setDraft={setDraft} onClose={() => {}} />),
    );
    expect(setDraft).toHaveBeenCalledWith("");
    expect(q("card-change-revoked")).not.toBeNull();
    expect(settleSpy).not.toHaveBeenCalled();
  });
});
