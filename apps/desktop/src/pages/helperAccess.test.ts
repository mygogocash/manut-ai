// Pure helper access transition detection, single-notice deduplication, and fail-closed approval recomputation
// (item #1134, UX U06: Tell a helper when their access changes during a task).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { announceDraftGen, raiseDraftGen } from "../app/draftScope";
import { LANGS, setLang } from "../i18n";
import type { ShopLeft, ShopRow } from "../lib/protocol";
import { pinComputerZone } from "../lib/zone";
import type { ApprovalItem } from "../state/store";
import {
  accessChangeMessage,
  accessFor,
  barredWords,
  buildAccessSnapshot,
  cachedHelperPlace,
  canActOnApproval,
  canEditApproval,
  clearHelperPlaceCache,
  createNoticeTracker,
  denialMessage,
  deriveStoreAccessSnapshot,
  detectAccessTransition,
  forgetHelperPlace,
  isDepartedCode,
  isWithinHelperHours,
  MAX_NOTIFIED_TRANSITIONS,
  recordNotice,
  rememberHelperPlace,
  shouldDismissReview,
  type HelperAccessSnapshot,
} from "./helperAccess";

const SHOP_A: ShopRow = { id: "pilot:shop-a", name: "Northlight Studio", owner: "Fon", role: "helper" };
const OWNER_A: ShopRow = { id: "pilot:shop-a", name: "Northlight Studio", owner: "Fon", role: "owner" };
const SHOP_B: ShopRow = { id: "pilot:shop-b", name: "Suan Dok", owner: "Ploy", role: "helper" };

// Bangkok is UTC+7: 10:00 Bangkok = 03:00 UTC, 17:00 Bangkok = 10:00 UTC, 22:30 Bangkok = 15:30 UTC.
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

function snap(over: Partial<HelperAccessSnapshot> = {}): HelperAccessSnapshot {
  return buildAccessSnapshot({
    shop: SHOP_A.id,
    row: SHOP_A,
    place: { hours: { from: "09:00", to: "17:00" }, mayHours: true, sees: { sales: true, chats: true } },
    nowMs: bkk(10, 0),
    timeZone: "Asia/Bangkok",
    ...over,
  });
}

beforeEach(() => {
  setLang("en");
  pinComputerZone("Asia/Bangkok");
  clearHelperPlaceCache();
});
afterEach(() => {
  setLang("en");
  pinComputerZone(null);
  clearHelperPlaceCache();
});

describe("isWithinHelperHours", () => {
  it("allows daytime windows up to the closing minute and blocks at and outside the boundary", () => {
    const day = { from: "09:00", to: "17:00" };
    expect(isWithinHelperHours(day, bkk(8, 59), "Asia/Bangkok")).toBe(false);
    expect(isWithinHelperHours(day, bkk(9, 0), "Asia/Bangkok")).toBe(true);
    expect(isWithinHelperHours(day, bkk(16, 59), "Asia/Bangkok")).toBe(true);
    expect(isWithinHelperHours(day, bkk(17, 0), "Asia/Bangkok")).toBe(false);
  });

  it("handles overnight windows crossing midnight and fails closed on invalid input", () => {
    const night = { from: "21:00", to: "06:00" };
    expect(isWithinHelperHours(night, bkk(20, 59), "Asia/Bangkok")).toBe(false);
    expect(isWithinHelperHours(night, bkk(21, 0), "Asia/Bangkok")).toBe(true);
    expect(isWithinHelperHours(night, bkk(2, 30), "Asia/Bangkok")).toBe(true);
    expect(isWithinHelperHours(night, bkk(5, 59), "Asia/Bangkok")).toBe(true);
    expect(isWithinHelperHours(night, bkk(6, 0), "Asia/Bangkok")).toBe(false);
    expect(isWithinHelperHours(null, bkk(12, 0), "Asia/Bangkok")).toBe(true);
    expect(isWithinHelperHours({ from: "09:00", to: "09:00" }, bkk(9, 0), "Asia/Bangkok")).toBe(false);
    expect(isWithinHelperHours(night, Number.NaN, "Asia/Bangkok")).toBe(false);
    expect(isWithinHelperHours(night, bkk(22, 0), "Mars/Olympus")).toBe(false);
  });
});

describe("detectAccessTransition", () => {
  it("detects removal, role reduction, hours boundary, hours grant revocation, and sees reduction", () => {
    const before = snap();
    const left: ShopLeft = { id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, why: "removed", at: 1_700_000_000 };
    const removed = buildAccessSnapshot({ shop: SHOP_A.id, row: null, left, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });
    expect(detectAccessTransition(before, removed)).toMatchObject({ kind: "removed", mustDismissReview: true, left });

    const ownerBefore = buildAccessSnapshot({ shop: SHOP_A.id, row: OWNER_A, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });
    expect(detectAccessTransition(ownerBefore, before)).toMatchObject({ kind: "role_reduced", mustDismissReview: true });

    const afterHours = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: SHOP_A,
      place: { hours: { from: "09:00", to: "17:00" }, mayHours: true, sees: { sales: true, chats: true } },
      nowMs: bkk(17, 0),
      timeZone: "Asia/Bangkok",
    });
    expect(detectAccessTransition(before, afterHours)).toMatchObject({ kind: "hours_outside", mustDismissReview: true });

    const noGrant = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: SHOP_A,
      place: { hours: null, mayHours: false, sees: { sales: true, chats: true } },
      nowMs: bkk(10, 0),
      timeZone: "Asia/Bangkok",
    });
    expect(detectAccessTransition(before, noGrant)).toMatchObject({ kind: "hours_grant_revoked", mustDismissReview: false });

    const noChats = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: SHOP_A,
      place: { hours: { from: "09:00", to: "17:00" }, mayHours: true, sees: { sales: true, chats: false } },
      nowMs: bkk(10, 0),
      timeZone: "Asia/Bangkok",
    });
    expect(detectAccessTransition(before, noChats)).toMatchObject({
      kind: "sees_reduced",
      lostSees: ["chats"],
      mustDismissReview: true,
    });

    const noSales = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: SHOP_A,
      place: { hours: { from: "09:00", to: "17:00" }, mayHours: true, sees: { sales: false, chats: true } },
      nowMs: bkk(10, 0),
      timeZone: "Asia/Bangkok",
    });
    expect(detectAccessTransition(before, noSales)).toMatchObject({
      kind: "sees_reduced",
      lostSees: ["sales"],
      mustDismissReview: false,
    });
  });

  it("ignores cross-workspace switches, leaves owner view unaffected, and never falsely claims removal on failed refresh", () => {
    const ownerA = buildAccessSnapshot({ shop: SHOP_A.id, row: OWNER_A, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });
    const helperB = buildAccessSnapshot({ shop: SHOP_B.id, row: SHOP_B, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });
    expect(detectAccessTransition(ownerA, helperB)).toBeNull();
    expect(detectAccessTransition(ownerA, ownerA)).toBeNull();

    const failed = buildAccessSnapshot({ shop: SHOP_A.id, row: null, refreshFailed: true, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" });
    expect(detectAccessTransition(snap(), failed)).toBeNull();
  });
});

describe("single-notice deduplication (AccessNoticeTracker)", () => {
  it("notifies strictly once per transition, re-notifies only after genuine recovery, and bounds stored keys", () => {
    const inside = snap();
    const outside = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: SHOP_A,
      place: { hours: { from: "09:00", to: "17:00" }, mayHours: true, sees: { sales: true, chats: true } },
      nowMs: bkk(17, 5),
      timeZone: "Asia/Bangkok",
    });
    const t1 = detectAccessTransition(inside, outside);
    expect(t1?.kind).toBe("hours_outside");

    let tracker = createNoticeTracker();
    const first = recordNotice(tracker, t1, outside);
    expect(first.notify).toEqual(t1);
    tracker = first.tracker;

    // Duplicate delivery of the same transition emits nothing.
    const dup = recordNotice(tracker, t1, outside);
    expect(dup.notify).toBeNull();
    tracker = dup.tracker;

    // Returning inside hours clears the key so a future crossing notifies once again.
    tracker = recordNotice(tracker, null, inside).tracker;
    const nextDay = recordNotice(tracker, t1, outside);
    expect(nextDay.notify).toEqual(t1);
    tracker = nextDay.tracker;

    // Tracker stays strictly bounded.
    for (let i = 0; i < MAX_NOTIFIED_TRANSITIONS + 15; i += 1) {
      const s = buildAccessSnapshot({ shop: `pilot:shop-${i}`, row: null, left: { id: `pilot:shop-${i}`, name: `Shop ${i}`, owner: "Fon", why: "removed", at: i } });
      const prev = buildAccessSnapshot({ shop: `pilot:shop-${i}`, row: { id: `pilot:shop-${i}`, name: `Shop ${i}`, owner: "Fon", role: "helper" } });
      tracker = recordNotice(tracker, detectAccessTransition(prev, s), s).tracker;
    }
    expect(tracker.seen.length).toBeLessThanOrEqual(MAX_NOTIFIED_TRANSITIONS);
  });

  it("re-arms single-switch sees_reduced notices after that switch recovers even while the other switch stays off", () => {
    const chatsOnly = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: SHOP_A,
      place: { hours: null, mayHours: false, sees: { sales: false, chats: true } },
      nowMs: bkk(10, 0),
      timeZone: "Asia/Bangkok",
    });
    const bothOff = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: SHOP_A,
      place: { hours: null, mayHours: false, sees: { sales: false, chats: false } },
      nowMs: bkk(10, 0),
      timeZone: "Asia/Bangkok",
    });

    const firstTr = detectAccessTransition(chatsOnly, bothOff);
    expect(firstTr).toMatchObject({ kind: "sees_reduced", lostSees: ["chats"], mustDismissReview: true });
    let tracker = createNoticeTracker();
    const first = recordNotice(tracker, firstTr, bothOff);
    expect(first.notify).toEqual(firstTr);
    tracker = first.tracker;

    // Regaining chats (with sales still false) clears the chats-lost key so a second revocation notifies once again.
    tracker = recordNotice(tracker, null, chatsOnly).tracker;
    const secondTr = detectAccessTransition(chatsOnly, bothOff);
    const second = recordNotice(tracker, secondTr, bothOff);
    expect(second.notify).toEqual(secondTr);
  });
});

describe("fail-closed approval authority recomputation", () => {
  it("delegates role boundaries to approval-core mayDecide and blocks removed, outside-hours, wrong-shop, and failed-refresh actions", () => {
    const ownerSnap = buildAccessSnapshot({ shop: SHOP_A.id, row: OWNER_A, nowMs: bkk(22, 0), timeZone: "Asia/Bangkok" });
    expect(canActOnApproval(ownerSnap, ask({ approvalKind: "money" }))).toEqual({ allowed: true });
    expect(canActOnApproval(ownerSnap, ask({ approvalKind: "public_post" }))).toEqual({ allowed: true });
    expect(canEditApproval(ownerSnap, ask({ approvalKind: "reply" }))).toEqual({ allowed: true });

    const helperIn = snap();
    expect(canActOnApproval(helperIn, ask({ approvalKind: "reply" }))).toEqual({ allowed: true });
    expect(canActOnApproval(helperIn, ask({ approvalKind: "message" }))).toEqual({ allowed: true });
    expect(canActOnApproval(helperIn, ask({ approvalKind: "money" }))).toEqual({ allowed: false, reason: "role_not_permitted" });
    expect(canActOnApproval(helperIn, ask({ approvalKind: "public_post" }))).toEqual({ allowed: false, reason: "role_not_permitted" });
    expect(canActOnApproval(helperIn, ask({ approvalKind: "payment_confirmation" }))).toEqual({ allowed: false, reason: "role_not_permitted" });
    expect(canActOnApproval(helperIn, ask({ approvalKind: "command" }))).toEqual({ allowed: false, reason: "role_not_permitted" });
    // Defense-in-depth: an item marked passOn is denied for helpers even if synthetic choices were left populated.
    expect(canActOnApproval(helperIn, ask({ approvalKind: "reply", passOn: true }))).toEqual({ allowed: false, reason: "role_not_permitted" });

    const helperOut = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: SHOP_A,
      place: { hours: { from: "09:00", to: "17:00" }, mayHours: true },
      nowMs: bkk(18, 0),
      timeZone: "Asia/Bangkok",
    });
    expect(canEditApproval(helperOut, ask({ approvalKind: "reply" }))).toEqual({ allowed: false, reason: "outside_hours" });
    expect(shouldDismissReview(helperOut, ask({ approvalKind: "reply" }))).toEqual({ dismiss: true, reason: "outside_hours" });

    const removed = buildAccessSnapshot({
      shop: SHOP_A.id,
      row: null,
      left: { id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, why: "removed", at: null },
    });
    expect(canActOnApproval(removed, ask({ approvalKind: "reply" }))).toEqual({ allowed: false, reason: "removed" });
    expect(shouldDismissReview(removed, ask({ approvalKind: "reply" }))).toEqual({ dismiss: true, reason: "removed" });

    const wrongShop = ask({ shop: { id: SHOP_B.id, name: SHOP_B.name, owner: SHOP_B.owner, role: "helper" } });
    expect(canActOnApproval(helperIn, wrongShop)).toEqual({ allowed: false, reason: "wrong_shop" });

    // Failed refresh blocks submit fail-closed WITHOUT dismissing as removed.
    const failed = buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, refreshFailed: true });
    expect(canEditApproval(failed, ask({ approvalKind: "reply" }))).toEqual({ allowed: false, reason: "refresh_failed" });
    expect(shouldDismissReview(failed, ask({ approvalKind: "reply" }))).toEqual({ dismiss: false, reason: "refresh_failed" });
  });

  it("reads the access to the ask's own workspace, else to the one in view, at the moment it is asked", () => {
    const shops = { list: [OWNER_A, SHOP_B], current: OWNER_A.id, left: [], dismissed: [], loaded: true, switching: null };
    const of = (row: ShopRow) => ask({ shop: { id: row.id, name: row.name, owner: row.owner, role: row.role } });
    rememberHelperPlace({ shop: SHOP_B.id, hours: { from: "09:00", to: "17:00" }, mayHours: true });
    expect(accessFor(shops, of(SHOP_B), Date.now())).toMatchObject({ shop: SHOP_B.id, role: "helper", hours: { from: "09:00", to: "17:00" } });
    expect(accessFor(shops, ask({ shop: undefined }), Date.now())).toMatchObject({ shop: OWNER_A.id, role: "owner" });
    // the hours are judged by the moment it is asked for, not by the clock here
    expect([bkk(8, 59), bkk(9, 0), bkk(16, 59), bkk(17, 0)].map((at) => accessFor(shops, of(SHOP_B), at)?.outsideHours)).toEqual([true, false, false, true]);
    // one that is no longer in the list is over
    expect(accessFor({ ...shops, list: [OWNER_A] }, of(SHOP_B), Date.now())).toMatchObject({ role: null, left: { why: "gone" } });
    // no workspace to read, and a store that has none
    expect(accessFor({ ...shops, current: null }, ask({ shop: undefined }), Date.now())).toBeNull();
    expect(accessFor(undefined, of(SHOP_B), Date.now())).toBeNull();
  });

  it("says why the person may not answer, and nothing for an owner or for what the ask itself leaves to the owner", () => {
    const reply = ask({ approvalKind: "reply" });
    const owner = buildAccessSnapshot({ shop: SHOP_A.id, row: OWNER_A });
    const after = buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true }, nowMs: bkk(17, 0), timeZone: "Asia/Bangkok" });
    expect(barredWords(null, reply)).toBeNull();
    expect(barredWords(snap(), reply)).toBeNull();
    expect(barredWords(after, reply)).toBe("Your access changed. Outside your usual hours (09:00 to 17:00), this workspace is read-only.");
    // an owner may answer whatever the ask is, unless their access could not be checked
    expect(barredWords(owner, ask({ choices: [] }))).toBeNull();
    expect(barredWords({ ...owner, refreshFailed: true }, reply)).toBe("Confirm your access before acting.");
    // what only the owner may decide offers to ask them, until something else stands in the way
    const refund = ask({ approvalKind: "money", choices: [], passOn: true });
    expect(barredWords(snap(), refund)).toBeNull();
    expect(barredWords(after, refund)).toBe("Your access changed. Outside your usual hours (09:00 to 17:00), this workspace is read-only.");
    expect(barredWords(snap(), ask({ approvalKind: "money", choices: [] }))).toBe("Only Fon can approve this.");
  });

  it("derives live workspace snapshots from store shops slice and speaks all four locales cleanly", () => {
    const left: ShopLeft = { id: SHOP_A.id, name: SHOP_A.name, owner: SHOP_A.owner, why: "removed", at: null };
    const derived = deriveStoreAccessSnapshot({ list: [], current: SHOP_A.id, left: [left], loaded: true }, SHOP_A.id);
    expect(derived?.role).toBeNull();
    expect(derived?.left).toEqual(left);

    const disappeared = deriveStoreAccessSnapshot({ list: [], current: SHOP_A.id, left: [], loaded: true }, SHOP_A.id, {
      fallbackShop: { name: SHOP_A.name, owner: SHOP_A.owner, role: "helper" },
    });
    expect(disappeared?.role).toBeNull();
    expect(disappeared?.left?.why).toBe("gone");

    expect(isDepartedCode("removed")).toBe(true);
    expect(isDepartedCode("unlinked")).toBe(true);
    expect(isDepartedCode("gone")).toBe(true);
    expect(isDepartedCode("offline")).toBe(false);
    expect(isDepartedCode("unavailable")).toBe(false);

    // HelperPlace cache is FIFO-bounded at MAX_NOTIFIED_TRANSITIONS and supports forgetHelperPlace.
    for (let i = 0; i < MAX_NOTIFIED_TRANSITIONS + 10; i += 1) {
      rememberHelperPlace({ shop: `pilot:cache-${i}`, hours: null, mayHours: true });
    }
    expect(cachedHelperPlace("pilot:cache-0")).toBeNull();
    expect(cachedHelperPlace(`pilot:cache-${MAX_NOTIFIED_TRANSITIONS + 9}`)).toEqual({
      shop: `pilot:cache-${MAX_NOTIFIED_TRANSITIONS + 9}`,
      hours: null,
      mayHours: true,
    });
    forgetHelperPlace(`pilot:cache-${MAX_NOTIFIED_TRANSITIONS + 9}`);
    expect(cachedHelperPlace(`pilot:cache-${MAX_NOTIFIED_TRANSITIONS + 9}`)).toBeNull();

    // Deliberate sign-out clears cached helper places via onDraftGen so a shared machine never leaks them.
    rememberHelperPlace({ shop: SHOP_A.id, hours: { from: "09:00", to: "17:00" }, mayHours: true, sees: { sales: true, chats: true } });
    expect(cachedHelperPlace(SHOP_A.id)).not.toBeNull();
    raiseDraftGen();
    announceDraftGen();
    expect(cachedHelperPlace(SHOP_A.id)).toBeNull();

    const transitions = [
      detectAccessTransition(snap(), buildAccessSnapshot({ shop: SHOP_A.id, row: null, left })),
      detectAccessTransition(buildAccessSnapshot({ shop: SHOP_A.id, row: OWNER_A }), snap()),
      detectAccessTransition(
        snap(),
        buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true }, nowMs: bkk(18, 0), timeZone: "Asia/Bangkok" }),
      ),
      detectAccessTransition(snap(), buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: null, mayHours: false }, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" })),
      detectAccessTransition(
        snap(),
        buildAccessSnapshot({ shop: SHOP_A.id, row: SHOP_A, place: { hours: { from: "09:00", to: "17:00" }, mayHours: true, sees: { sales: false, chats: false } }, nowMs: bkk(10, 0), timeZone: "Asia/Bangkok" }),
      ),
    ];
    for (const lang of LANGS) {
      setLang(lang);
      for (const tr of transitions) {
        expect(tr).not.toBeNull();
        const msg = accessChangeMessage(tr!);
        expect(msg.title, `${lang} ${tr!.kind}`).not.toMatch(/people\.|\{/);
        expect(msg.body, `${lang} ${tr!.kind}`).not.toMatch(/people\.|\{/);
      }
      for (const reason of ["refresh_failed", "removed", "outside_hours", "role_not_permitted", "wrong_shop", "not_offered"] as const) {
        expect(denialMessage(reason, snap()), `${lang} ${reason}`).not.toMatch(/people\.|\{/);
      }
    }
  });
});
