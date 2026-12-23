// @vitest-environment jsdom
// Scoped single-use photo-read grant tests (item #1161, UX I01):
// - Defer -> reopen -> decline reads 0 files, creates 0 previews, and requires a fresh decision for any later ask.
// - Supported single-use grant executes at most 1 read across simultaneous clients; second attempt, wrong job,
//   changed target folder, symlinked folder, expired grant, closed job, or revoked access all fail closed.
// - Unsupported platforms explain the limitation and keep Allow disabled (both UI and controller).
// - Helpers are refused via approval-core owner-only policy (`mayDecide("helper", "command") === false`).
// - History retains minimal metadata ONLY (zero raw images, zero full paths, never implies background access)
//   and wipes cleanly on draftGen / sign-out.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { setLang } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { askLines, canApproveHere } from "../pages/home";
import { blankState } from "../state/blank";
import { askText } from "../state/selectors";
import type { AppState, ApprovalItem } from "../state/store";
import { PhotoReadCard } from "./PhotoReadCard";
import {
  clearPhotoReadHistory,
  clearPhotoReadSessions,
  createSyntheticPhotoReadAdapter,
  listPhotoReadHistory,
  parsePhotoReadAsk,
  PHOTO_READ_OPERATION,
  photoReadHistoryToActivityEvents,
  PhotoReadGrantSession,
  setPhotoReadAdapterForTest,
  type PhotoReadActor,
  type PhotoReadAsk,
} from "./photoReadGrant";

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

vi.mock("../state/store", async (original) => {
  const actual = await original<typeof import("../state/store")>();
  return {
    ...actual,
    useStore: () => useSyncExternalStore(storeBox.subscribe, () => storeBox.snapshot) as never,
    getStore: () => ({ getState: () => storeBox.state, actions: storeBox.actions }) as never,
  };
});

const { ReviewDialog } = await import("../chat/cards/ReviewDialog");

const SHOP_OWNER: ShopRow = { id: "pilot:shop-a", name: "Northlight Studio", owner: "Fon", role: "owner" };
const SHOP_HELPER: ShopRow = { id: "pilot:shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" };

function setStoreState(patch: Partial<AppState>): void {
  storeBox.state = { ...(storeBox.state as AppState), ...patch };
  storeBox.snapshot = { ...(storeBox.state as AppState), ...storeBox.actions };
  for (const l of storeBox.listeners) l();
}

const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);
const FOLDER = "/Users/owner/Pictures/menu-photos";
const OTHER_FOLDER = "/Users/owner/Pictures/private-docs";

const OWNER: PhotoReadActor = { id: "owner-1", role: "owner", authorized: true };
const HELPER: PhotoReadActor = { id: "helper-1", role: "helper", authorized: true };
const REVOKED_OWNER: PhotoReadActor = { id: "owner-1", role: "owner", authorized: false };

function makeAsk(over: Partial<PhotoReadAsk> = {}): PhotoReadAsk {
  return {
    requestId: "req-photo-1",
    jobId: "job-menu-1",
    revision: 1,
    member: "Pim",
    purpose: "Pick one dish photo for today's menu post",
    folderPath: FOLDER,
    folderName: "menu-photos",
    operation: PHOTO_READ_OPERATION,
    durationMs: 5 * 60 * 1_000,
    createdAt: NOW,
    expiresAt: NOW + 5 * 60 * 1_000,
    shopId: "pilot:shop-a",
    ...over,
  };
}

let host: HTMLDivElement;
let root: Root;
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

beforeEach(() => {
  setLang("en");
  clearPhotoReadHistory();
  clearPhotoReadSessions();
  setPhotoReadAdapterForTest(null);
  storeBox.actions = { respondApproval: vi.fn(async () => ({ ok: true })) };
  storeBox.state = { ...blankState(), botsRead: "read" };
  storeBox.snapshot = { ...(storeBox.state as AppState), ...storeBox.actions };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearPhotoReadHistory();
  clearPhotoReadSessions();
  setPhotoReadAdapterForTest(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("photoReadGrant controller & boundary invariants (#1161 UX I01)", () => {
  it("defer -> reopen -> decline reads 0 files, creates 0 previews, and forces a new requestId for a later ask", async () => {
    let clock = NOW;
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: { [FOLDER]: ["pad-thai.jpg", "mango-rice.png"] },
      now: () => clock,
    });
    const session = new PhotoReadGrantSession(makeAsk(), adapter, () => clock);

    session.defer();
    expect(session.deferred).toBe(true);
    expect(session.approvalRecord.status).toBe("pending");
    expect(adapter.stats.readCount).toBe(0);
    expect(adapter.stats.previewCount).toBe(0);

    session.reopen();
    expect(session.deferred).toBe(false);
    expect(session.approvalRecord.status).toBe("pending");
    expect(adapter.stats.readCount).toBe(0);

    clock += 2_000;
    const declined = session.decline(OWNER);
    expect(declined).toEqual({ ok: true, kind: "declined" });
    expect(session.approvalRecord.status).toBe("decided");
    expect(adapter.stats.readCount).toBe(0);
    expect(adapter.stats.previewCount).toBe(0);
    expect(adapter.stats.issueCount).toBe(0);

    // Attempting to allow the declined request fails closed; a later ask needs a fresh decision & requestId.
    const lateAllow = await session.allowOnce(OWNER);
    expect(lateAllow).toEqual({ ok: false, reason: "already_decided" });
    expect(adapter.stats.readCount).toBe(0);

    // A fresh request with a new requestId requires its own new decision and works cleanly.
    const freshSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-photo-2" }), adapter, () => clock);
    const allowed = await freshSession.allowOnce(OWNER);
    expect(allowed.ok).toBe(true);
    expect(adapter.stats.readCount).toBe(1);
  });

  it("enforces at most one authorized read across simultaneous clients and blocks reuse, wrong job, changed/symlink folder, expiry, close, and revoke", async () => {
    let clock = NOW;
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: {
        [FOLDER]: ["pad-thai.jpg", "mango-rice.png", ".env"],
        [OTHER_FOLDER]: ["tax.jpg"],
      },
      now: () => clock,
    });

    // Simultaneous clients racing allowOnce on the same request settle strictly once (<= 1 read).
    const raceSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-race" }), adapter, () => clock);
    const [r1, r2, r3] = await Promise.all([
      raceSession.allowOnce(OWNER),
      raceSession.allowOnce(OWNER),
      raceSession.allowOnce(OWNER),
    ]);
    const wins = [r1, r2, r3].filter((r) => r.ok);
    const losses = [r1, r2, r3].filter((r) => !r.ok);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(2);
    expect(adapter.stats.readCount).toBe(1);
    expect(adapter.stats.previewCount).toBe(0);

    // Direct second consume attempt on the issued grant fails closed (`already_consumed`).
    const grantId = raceSession.grantId!;
    await expect(
      adapter.consumeGrant({
        grantId,
        jobId: "job-menu-1",
        revision: 1,
        folderPath: FOLDER,
        operation: PHOTO_READ_OPERATION,
        nowMs: clock + 1_000,
      }),
    ).rejects.toThrow("already_consumed");
    expect(adapter.stats.readCount).toBe(1);

    // Wrong job, changed target folder, symlinked folder, expired grant, closed job, and revoked access all fail closed with 0 reads.
    const issued = await adapter.issueGrant({
      jobId: "job-scope",
      requestId: "req-scope",
      revision: 1,
      folderPath: FOLDER,
      operation: PHOTO_READ_OPERATION,
      member: "Pim",
      purpose: "Inspect",
      expiresAtMs: clock + 60_000,
      nowMs: clock,
    });

    await expect(
      adapter.consumeGrant({ grantId: issued.grantId, jobId: "job-other", revision: 1, folderPath: FOLDER, operation: PHOTO_READ_OPERATION, nowMs: clock + 1_000 }),
    ).rejects.toThrow("wrong_job");
    await expect(
      adapter.consumeGrant({ grantId: issued.grantId, jobId: "job-scope", revision: 1, folderPath: OTHER_FOLDER, operation: PHOTO_READ_OPERATION, nowMs: clock + 1_000 }),
    ).rejects.toThrow("target_changed");

    adapter.markSymlink(FOLDER, true);
    await expect(
      adapter.consumeGrant({ grantId: issued.grantId, jobId: "job-scope", revision: 1, folderPath: FOLDER, operation: PHOTO_READ_OPERATION, nowMs: clock + 1_000 }),
    ).rejects.toThrow("symlink_not_allowed");
    adapter.markSymlink(FOLDER, false);

    // Revoking access ends active grant immediately.
    await adapter.revoke({ grantId: issued.grantId });
    await expect(
      adapter.consumeGrant({ grantId: issued.grantId, jobId: "job-scope", revision: 1, folderPath: FOLDER, operation: PHOTO_READ_OPERATION, nowMs: clock + 1_000 }),
    ).rejects.toThrow("access_revoked");

    // Closing a job ends its active grant immediately.
    const closeSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-close", jobId: "job-close" }), adapter, () => clock);
    await closeSession.closeJob();
    expect(await closeSession.allowOnce(OWNER)).toEqual({ ok: false, reason: "job_closed" });

    // Expired grant fails closed.
    const expSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-exp", expiresAt: clock + 10_000 }), adapter, () => clock);
    clock += 10_000;
    expect(await expSession.allowOnce(OWNER)).toEqual({ ok: false, reason: "expired" });

    // Helper and unauthorized actors fail closed via approval-core owner-only policy.
    const helperSession = new PhotoReadGrantSession(makeAsk({ requestId: "req-helper", expiresAt: clock + 60_000 }), adapter, () => clock);
    expect(await helperSession.allowOnce(HELPER)).toEqual({ ok: false, reason: "not_permitted" });
    expect(await helperSession.allowOnce(REVOKED_OWNER)).toEqual({ ok: false, reason: "not_permitted" });

    // Still strictly 1 read total across all refusal checks!
    expect(adapter.stats.readCount).toBe(1);
  });

  it("logs minimal metadata only to Activity history with zero full paths or raw images and clears on draftGen", async () => {
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: { [FOLDER]: ["pad-thai.jpg", "mango-rice.png"] },
      now: () => NOW,
    });
    const session = new PhotoReadGrantSession(makeAsk({ requestId: "req-hist" }), adapter, () => NOW);
    const out = await session.allowOnce(OWNER);
    expect(out.ok).toBe(true);

    const entries = listPhotoReadHistory("pilot:shop-a");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      jobId: "job-menu-1",
      member: "Pim",
      folderLabel: "menu-photos",
      operation: "photo_read",
      outcome: "read_once",
      filesInspected: 2,
      singleUseEnded: true,
    });

    // Zero full filesystem paths or raw image payloads anywhere in history or ActivityEvent projection.
    const events = photoReadHistoryToActivityEvents(entries);
    expect(events).toHaveLength(1);
    expect(events[0].text).toBeNull();
    expect(events[0].note).toContain("No background access");
    const serialized = JSON.stringify({ entries, events });
    expect(serialized).not.toContain("/Users/owner");
    expect(serialized).not.toContain("data:image");

    // Sign-out / draftGen bump wipes minimal history cleanly.
    raiseDraftGen();
    announceDraftGen();
    expect(listPhotoReadHistory("pilot:shop-a")).toHaveLength(0);
  });

  it("parses structured photo_read approvals and rejects non-photo or relative-path envelopes fail-closed", () => {
    const valid: ApprovalItem = {
      kind: "approval",
      id: "a-photo",
      ts: Math.floor(NOW / 1000),
      request_id: "req-p1",
      revision: 1,
      title: "Inspect menu photos",
      command: `photo_read:${JSON.stringify({ jobId: "job-9", folderPath: FOLDER, purpose: "Pick menu photo", durationMs: 300_000 })}`,
      choices: ["once", "deny"],
      member: "Pim",
    };
    expect(parsePhotoReadAsk(valid)).toMatchObject({
      requestId: "req-p1",
      jobId: "job-9",
      folderPath: FOLDER,
      folderName: "menu-photos",
      operation: "photo_read",
    });

    // Relative path or non-photo operation fails closed (returns null).
    expect(
      parsePhotoReadAsk({
        ...valid,
        command: `photo_read:${JSON.stringify({ jobId: "job-9", folderPath: "relative/photos", operation: "photo_read" })}`,
      }),
    ).toBeNull();
    expect(
      parsePhotoReadAsk({
        ...valid,
        command: `photo_read:${JSON.stringify({ jobId: "job-9", folderPath: FOLDER, operation: "shell_exec" })}`,
      }),
    ).toBeNull();
  });
});

describe("PhotoReadCard UI (#1161 UX I01)", () => {
  it("shows member, purpose, exact folder, operation, duration/expiry; keeps Allow disabled on unsupported platforms", async () => {
    const unsupported = createSyntheticPhotoReadAdapter({
      supported: false,
      folders: { [FOLDER]: ["pad-thai.jpg"] },
      now: () => NOW,
    });

    await act(async () => {
      root.render(<PhotoReadCard ask={makeAsk()} actor={OWNER} adapter={unsupported} now={() => NOW} />);
    });

    expect(text(q("photo-read-member"))).toBe("Pim");
    expect(text(q("photo-read-purpose"))).toContain("Pick one dish photo");
    expect(text(q("photo-read-folder"))).toBe("menu-photos");
    expect(text(q("photo-read-operation"))).toContain("photo_read");
    expect(text(q("photo-read-duration"))).toContain("Single read");
    expect(text(q("photo-read-unsupported"))).toContain("One-read enforcement is unavailable");

    const disabledAllow = q("photo-read-allow-disabled") as HTMLButtonElement | null;
    expect(disabledAllow).not.toBeNull();
    expect(disabledAllow!.disabled).toBe(true);
    expect(q("photo-read-confirm-step1")).toBeNull();
    expect(unsupported.stats.readCount).toBe(0);
  });

  it("supports defer -> reopen -> decline (0 reads) and single-use two-step allow (1 read) on supported platforms", async () => {
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: { [FOLDER]: ["pad-thai.jpg", "mango-rice.png"] },
      now: () => NOW,
    });

    // 1. Defer -> reopen -> decline reads 0 files.
    await act(async () => {
      root.render(<PhotoReadCard ask={makeAsk({ requestId: "req-ui-1" })} actor={OWNER} adapter={adapter} now={() => NOW} />);
    });
    act(() => q("photo-read-defer")!.click());
    expect(text(q("photo-read-deferred-note"))).toContain("No files read");
    expect(adapter.stats.readCount).toBe(0);

    act(() => q("photo-read-reopen")!.click());
    expect(q("photo-read-confirm-step1")).not.toBeNull();

    await act(async () => {
      q("photo-read-decline")!.click();
    });
    expect(text(q("photo-read-settled-declined"))).toContain("0 files read");
    expect(adapter.stats.readCount).toBe(0);
    expect(adapter.stats.previewCount).toBe(0);

    // 2. Fresh ask -> two-step confirm executes 1 scoped read and ends access immediately.
    await act(async () => {
      root.render(<PhotoReadCard ask={makeAsk({ requestId: "req-ui-2" })} actor={OWNER} adapter={adapter} now={() => NOW} />);
    });
    act(() => q("photo-read-confirm-step1")!.click());
    await act(async () => {
      q("photo-read-confirm-step2")!.click();
    });
    expect(text(q("photo-read-settled-ok"))).toContain("1 photo read completed");
    expect(text(q("photo-read-settled-ok"))).toContain("Access ended");
    expect(text(q("photo-read-settled-ok"))).toContain("2 photo(s)");
    expect(adapter.stats.readCount).toBe(1);
    expect(adapter.stats.previewCount).toBe(0);
  });

  it("blocks cross-surface Decline -> Allow split on same requestId, blocks Home 1-click approve, and strips raw paths from askLines/askText", async () => {
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: { [FOLDER]: ["pad-thai.jpg"] },
      now: () => NOW,
    });
    const revokeSpy = vi.spyOn(adapter, "revoke");
    setPhotoReadAdapterForTest(adapter);

    // 1. Cross-surface Decline on session A blocks Allow on a freshly created session B for the same requestId (0 reads).
    const ask = makeAsk({ requestId: "req-cross-surface" });
    const sessionA = new PhotoReadGrantSession(ask, adapter, () => NOW);
    expect(sessionA.decline(OWNER)).toEqual({ ok: true, kind: "declined" });
    const sessionB = new PhotoReadGrantSession(ask, adapter, () => NOW);
    expect(await sessionB.allowOnce(OWNER)).toEqual({ ok: false, reason: "already_decided" });
    expect(adapter.stats.readCount).toBe(0);

    // 2. draftGen / sign-out revokes active adapter grants and clears shared sessions.
    raiseDraftGen();
    announceDraftGen();
    expect(revokeSpy).toHaveBeenCalledWith({ revokeAll: true });

    // 3. HomePage 1-click bypass blocked and Home/Needs/Sidebar lines never leak raw JSON or full folderPath.
    const item: ApprovalItem = {
      kind: "approval",
      id: "approval-photo-home",
      ts: Math.floor(NOW / 1000),
      request_id: "req-photo-home",
      revision: 1,
      approvalKind: "photo_read",
      title: "Inspect menu photos",
      command: `photo_read:${JSON.stringify({ jobId: "job-home", folderPath: FOLDER, purpose: "Pick menu photo", durationMs: 300_000 })}`,
      choices: ["once", "deny"],
      member: "Pim",
    };
    expect(canApproveHere(item)).toBe(false);
    const lines = askLines(item);
    expect(lines.title).toBe("Pick menu photo");
    expect(lines.action).toBe("Inspect photos once (photo_read) · menu-photos");
    expect(JSON.stringify(lines)).not.toContain("/Users/owner");
    expect(JSON.stringify(lines)).not.toContain("photo_read:{");
    const summary = askText(item);
    expect(summary).toBe("Inspect photos once (photo_read) · menu-photos");
    expect(summary).not.toContain("/Users/owner");
    expect(summary).not.toContain("photo_read:{");
  });

  it("ReviewDialog permits workspace owner on approvalKind 'photo_read', blocks drifted scope before reading, and ticks live expiry", async () => {
    vi.useFakeTimers({ now: NOW });
    const adapter = createSyntheticPhotoReadAdapter({
      supported: true,
      folders: { [FOLDER]: ["pad-thai.jpg"], [OTHER_FOLDER]: ["secret.jpg"] },
      now: () => Date.now(),
    });
    setPhotoReadAdapterForTest(adapter);

    const makePhotoItem = (over: Partial<ApprovalItem> = {}, folder = FOLDER, expiresAt = NOW + 4_000): ApprovalItem => ({
      kind: "approval",
      id: "approval-rv-photo",
      ts: Math.floor(NOW / 1000),
      request_id: "req-rv-photo",
      revision: 1,
      approvalKind: "photo_read",
      title: "Inspect menu photos",
      command: `photo_read:${JSON.stringify({ jobId: "job-rv", folderPath: folder, purpose: "Pick menu photo", durationMs: 60_000, createdAt: NOW, expiresAt })}`,
      choices: ["once", "deny"],
      member: "Pim",
      shop: { id: SHOP_OWNER.id, name: SHOP_OWNER.name, owner: SHOP_OWNER.owner, role: "owner" },
      ...over,
    });

    const seedItem = (it: ApprovalItem, shopRow: ShopRow = SHOP_OWNER) =>
      setStoreState({
        botsRead: "read",
        bots: [{ name: "pim", display_name: "Pim", is_default: false, model: "m", provider: "p", description: "", status: "online", running: false }],
        chats: { pim: { items: [it], loaded: true, openError: null } as unknown as AppState["chats"][string] },
        shops: { ...blankState().shops, list: [shopRow], current: shopRow.id, left: [], loaded: true },
      });

    // 1. Owner is NOT locked out on workspace photo_read ask; helper IS blocked.
    const ownerItem = makePhotoItem({}, FOLDER, NOW + 60_000);
    seedItem(ownerItem, SHOP_OWNER);
    await act(async () => {
      root.render(<ReviewDialog bot="pim" item={ownerItem} onClose={() => {}} />);
    });
    expect(document.body.querySelector('[data-testid="review-blocked"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="review-confirm-step1"]')).not.toBeNull();

    // 2. Scope drift right before Step 2 click fails closed with 0 disk reads.
    act(() => {
      document.body.querySelector<HTMLElement>('[data-testid="review-confirm-step1"]')!.click();
    });
    // Mutate live store item silently (without triggering React re-render of ReviewDialog's reviewed scope) to a different folder.
    (storeBox.state as AppState).chats.pim.items = [makePhotoItem({ revision: 2 }, OTHER_FOLDER, NOW + 60_000)];
    await act(async () => {
      document.body.querySelector<HTMLElement>('[data-testid="review-confirm-step2"]')!.click();
    });
    expect(adapter.stats.readCount).toBe(0);
    expect(document.body.querySelector('[data-testid="review-error"]')).not.toBeNull();

    // 3. Helper is blocked on photo_read in ReviewDialog.
    const helperItem = makePhotoItem({ request_id: "req-rv-helper", shop: { id: SHOP_HELPER.id, name: SHOP_HELPER.name, owner: SHOP_HELPER.owner, role: "helper" } }, FOLDER, NOW + 60_000);
    seedItem(helperItem, SHOP_HELPER);
    await act(async () => {
      root.render(<ReviewDialog bot="pim" item={helperItem} onClose={() => {}} />);
    });
    expect(document.body.querySelector('[data-testid="review-confirm-step1"]')).toBeNull();

    // 4. Live expiry clock ticks for owners while ReviewDialog stays open past expiresAt.
    const shortItem = makePhotoItem({ request_id: "req-rv-exp" }, FOLDER, NOW + 4_000);
    seedItem(shortItem, SHOP_OWNER);
    await act(async () => {
      root.render(<ReviewDialog bot="pim" item={shortItem} onClose={() => {}} />);
    });
    expect(document.body.querySelector('[data-testid="review-confirm-step1"]')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(5_500);
    });
    expect(document.body.querySelector('[data-testid="review-photo-expired"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="review-confirm-step1"]')).toBeNull();
    expect(adapter.stats.readCount).toBe(0);
  });
});
