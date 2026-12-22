import { describe, expect, it } from "vitest";
import {
  InMemoryApprovalStore,
  allowanceCovers,
  allowanceIdOf,
  deciderOf,
  grantAllowance,
  inNightWindow,
  revokeAllowance,
  settleByAllowance,
  touchesMoney,
  type AllowanceRoutine,
  type ApprovalOption,
  type ApprovalRequest,
  type NewApprovalRequest,
  type StandingAllowance,
} from "../src/index";

/// The owner's standing allowance for night order-status replies (item 237f, the owner on 4 Dec
/// 2026: "yes that's ok"). Every test here is about when it does NOT let a reply go, as much as
/// when it does: anything not plainly an order status, at night, for that routine, still asks.

const NIGHT_ROUTINE: AllowanceRoutine = {
  id: "night-replies",
  action: "reply",
  timeZone: "Asia/Bangkok",
  trigger: { kind: "window", from: "21:00", to: "08:00" },
};

/// Bangkok is UTC+7 with no daylight saving, so 22:30 there is 15:30 UTC.
const bangkok = (day: number, hour: number, minute = 0): number => Date.UTC(2026, 11, day, hour - 7, minute);
const GRANTED = bangkok(4, 20);
const NIGHT = bangkok(4, 22, 30);
const AFTER_MIDNIGHT = bangkok(5, 3);
const MORNING = bangkok(5, 8);
const AFTERNOON = bangkok(5, 15);

const APPROVE: ApprovalOption = { id: "send", label: "Send", effect: "approve" };
const DECLINE: ApprovalOption = { id: "hold", label: "Don't send", effect: "decline" };

const TEXT = "ออเดอร์ #1042 ส่งออกแล้วค่ะ เลขพัสดุ TH123456789 ถึงพรุ่งนี้นะคะ";

function detail(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { text: TEXT, routineId: "night-replies", topic: "order_status", orderId: "1042", orderFound: true, ...over };
}

function request(over: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return { id: "req-1", kind: "reply", options: [APPROVE, DECLINE], revision: 1, createdAt: NIGHT, detail: detail(), ...over };
}

function granted(): StandingAllowance {
  const result = grantAllowance({ id: "al-1", routine: NIGHT_ROUTINE, role: "owner", grantedBy: "owner-1", now: GRANTED });
  if (!result.ok) throw new Error(`grant refused: ${result.refused}`);
  return result.allowance;
}

describe("granting", () => {
  it("is the owner's alone, and copies the routine's night window and zone", () => {
    const allowance = granted();
    expect(allowance).toEqual({
      id: "al-1",
      scope: "order_status_reply",
      routineId: "night-replies",
      window: { from: "21:00", to: "08:00", timeZone: "Asia/Bangkok" },
      grantedBy: "owner-1",
      grantedAt: GRANTED,
    });
    expect(allowance.revokedAt).toBeUndefined();
  });

  it("refuses a helper, who may decide a reply but not that replies need nobody", () => {
    expect(grantAllowance({ id: "al-1", routine: NIGHT_ROUTINE, role: "helper", grantedBy: "helper-1", now: GRANTED })).toEqual({
      ok: false,
      refused: "not_permitted",
    });
  });

  it("refuses a role it does not know", () => {
    const role = "admin" as unknown as "owner";
    expect(grantAllowance({ id: "al-1", routine: NIGHT_ROUTINE, role, grantedBy: "x", now: GRANTED })).toMatchObject({ ok: false, refused: "not_permitted" });
  });

  it("refuses a routine that does not reply", () => {
    for (const action of ["brief", "draft", "send", "pay", "delete"]) {
      expect(grantAllowance({ id: "a", routine: { ...NIGHT_ROUTINE, action }, role: "owner", grantedBy: "o", now: GRANTED }), action).toEqual({
        ok: false,
        refused: "not_a_reply_routine",
      });
    }
  });

  it("refuses anything but a window that crosses midnight and spans at most 12 hours", () => {
    const triggers = [
      { kind: "daily", from: "21:00", to: "08:00" },
      { kind: "window", from: "09:00", to: "17:00" },
      { kind: "window", from: "21:00", to: "21:00" },
      { kind: "window", from: "9pm", to: "08:00" },
      { kind: "window" },
      // Wider than 12 hours (720 minutes) across midnight: 12h01m to 23h59m.
      { kind: "window", from: "19:59", to: "08:00" },
      { kind: "window", from: "20:00", to: "08:01" },
      { kind: "window", from: "11:59", to: "00:00" },
      { kind: "window", from: "00:01", to: "00:00" },
      { kind: "window", from: "23:59", to: "23:58" },
      { kind: "window", from: "12:02", to: "11:58" },
    ];
    for (const trigger of triggers) {
      expect(grantAllowance({ id: "a", routine: { ...NIGHT_ROUTINE, trigger }, role: "owner", grantedBy: "o", now: GRANTED }), JSON.stringify(trigger)).toEqual({
        ok: false,
        refused: "not_a_night_window",
      });
    }
    // Exact 12-hour windows (720 minutes) and shorter midnight-crossing windows are allowed.
    for (const trigger of [
      { kind: "window", from: "20:00", to: "08:00" },
      { kind: "window", from: "21:00", to: "09:00" },
      { kind: "window", from: "12:00", to: "00:00" },
      { kind: "window", from: "23:59", to: "11:59" },
      { kind: "window", from: "23:59", to: "00:00" },
    ]) {
      expect(grantAllowance({ id: "a", routine: { ...NIGHT_ROUTINE, trigger }, role: "owner", grantedBy: "o", now: GRANTED }), JSON.stringify(trigger)).toMatchObject({
        ok: true,
      });
    }
  });

  it("refuses a missing id, owner, time or zone", () => {
    const base = { id: "a", routine: NIGHT_ROUTINE, role: "owner" as const, grantedBy: "o", now: GRANTED };
    expect(grantAllowance({ ...base, id: "" })).toMatchObject({ refused: "invalid" });
    expect(grantAllowance({ ...base, grantedBy: "" })).toMatchObject({ refused: "invalid" });
    expect(grantAllowance({ ...base, now: Number.NaN })).toMatchObject({ refused: "invalid" });
    expect(grantAllowance({ ...base, routine: { ...NIGHT_ROUTINE, timeZone: "Mars/Olympus" } })).toMatchObject({ refused: "invalid" });
  });
});

describe("what an allowance covers", () => {
  it("covers a plain order-status reply at night, by choosing the one approve option", () => {
    expect(allowanceCovers(granted(), request(), NIGHT)).toEqual({ covered: true, option: APPROVE });
    expect(allowanceCovers(granted(), request(), AFTER_MIDNIGHT)).toEqual({ covered: true, option: APPROVE });
  });

  it("covers nothing outside the night, in the shop's own time zone", () => {
    expect(allowanceCovers(granted(), request(), MORNING)).toEqual({ covered: false, reason: "outside_window" });
    expect(allowanceCovers(granted(), request(), AFTERNOON)).toEqual({ covered: false, reason: "outside_window" });
    // 21:00 UTC is 04:00 in Bangkok: inside. 14:00 UTC is 21:00 in Bangkok: the first minute inside.
    expect(allowanceCovers(granted(), request(), Date.UTC(2026, 11, 4, 14, 0)).covered).toBe(true);
    expect(allowanceCovers(granted(), request(), Date.UTC(2026, 11, 4, 13, 59)).covered).toBe(false);
  });

  it("covers nothing once revoked, from the instant it was revoked", () => {
    const revoked = revokeAllowance(granted(), NIGHT);
    expect(allowanceCovers(revoked, request(), NIGHT)).toEqual({ covered: false, reason: "revoked" });
    expect(allowanceCovers(revoked, request(), NIGHT - 1).covered).toBe(true);
    expect(allowanceCovers(revoked, request(), AFTER_MIDNIGHT)).toEqual({ covered: false, reason: "revoked" });
  });

  it("keeps the first revocation time when revoked twice", () => {
    const once = revokeAllowance(granted(), NIGHT);
    expect(revokeAllowance(once, AFTER_MIDNIGHT).revokedAt).toBe(NIGHT);
  });

  it("covers nothing before it was granted", () => {
    expect(allowanceCovers(granted(), request(), bangkok(3, 23))).toEqual({ covered: false, reason: "not_granted_yet" });
  });

  it("covers only replies: every other kind still asks", () => {
    for (const kind of ["message", "money", "public_post", "payment_confirmation", "command"] as const) {
      expect(allowanceCovers(granted(), request({ kind }), NIGHT), kind).toEqual({ covered: false, reason: "not_a_reply" });
    }
  });

  it("covers only its own routine's replies", () => {
    expect(allowanceCovers(granted(), request({ detail: detail({ routineId: "other" }) }), NIGHT)).toEqual({
      covered: false,
      reason: "not_this_routine",
    });
  });

  it("covers nothing the runtime does not call an order status", () => {
    for (const topic of ["complaint", "refund", "payment", "other", undefined]) {
      expect(allowanceCovers(granted(), request({ detail: detail({ topic }) }), NIGHT), String(topic)).toEqual({
        covered: false,
        reason: "not_order_status",
      });
    }
    for (const d of [undefined, null, "text", [TEXT], 42]) {
      expect(allowanceCovers(granted(), request({ detail: d }), NIGHT), JSON.stringify(d)).toEqual({ covered: false, reason: "not_order_status" });
    }
  });

  it("covers nothing about an order the shop cannot find", () => {
    for (const over of [{ orderFound: false }, { orderFound: "yes" }, { orderFound: undefined }, { orderId: "" }, { orderId: "  " }, { orderId: 1042 }]) {
      expect(allowanceCovers(granted(), request({ detail: detail(over) }), NIGHT), JSON.stringify(over)).toEqual({
        covered: false,
        reason: "order_not_found",
      });
    }
  });

  it("covers no reply with no text, or a long one", () => {
    for (const text of ["", "   ", undefined, 7, "ก".repeat(401)]) {
      expect(allowanceCovers(granted(), request({ detail: detail({ text }) }), NIGHT), String(text).slice(0, 10)).toEqual({
        covered: false,
        reason: "not_order_status",
      });
    }
    expect(allowanceCovers(granted(), request({ detail: detail({ text: "ก".repeat(400) }) }), NIGHT).covered).toBe(true);
  });

  it("covers no reply that speaks of money, a refund, a payment or a complaint, whatever the claim", () => {
    const texts = [
      "ส่งแล้วค่ะ ยอด 250 บาท",
      "Shipped. Total ฿250",
      "We will refund you tomorrow",
      "คืนเงินให้แล้วค่ะ",
      "Please transfer the rest",
      "รบกวนโอนเพิ่มนะคะ",
      "Sorry for the delay, it ships tomorrow",
      "ขอโทษที่ช้านะคะ",
      "Your order was cancelled",
      "Here is a discount code",
      "Pay by PromptPay",
      "Track it at https://example.com/x",
    ];
    for (const text of texts) {
      expect(allowanceCovers(granted(), request({ detail: detail({ text }) }), NIGHT), text).toEqual({ covered: false, reason: "touches_money" });
    }
  });

  it("covers nothing without exactly one approve option to choose", () => {
    expect(allowanceCovers(granted(), request({ options: [DECLINE] }), NIGHT)).toEqual({ covered: false, reason: "no_single_approve" });
    const twice = [APPROVE, { id: "send-now", label: "Send now", effect: "approve" as const }, DECLINE];
    expect(allowanceCovers(granted(), request({ options: twice }), NIGHT)).toEqual({ covered: false, reason: "no_single_approve" });
  });

  it("reads the window through a daylight-saving change in the zone's own clock", () => {
    const window = { from: "21:00", to: "08:00", timeZone: "America/New_York" };
    // 8 Mar 2026 is the spring change in New York: 02:30 local does not exist, 03:30 EDT is 07:30 UTC.
    expect(inNightWindow(window, Date.UTC(2026, 2, 8, 7, 30))).toBe(true);
    // 07:59 EDT (11:59 UTC) is inside, 08:00 EDT (12:00 UTC) is not.
    expect(inNightWindow(window, Date.UTC(2026, 2, 8, 11, 59))).toBe(true);
    expect(inNightWindow(window, Date.UTC(2026, 2, 8, 12, 0))).toBe(false);
    expect(inNightWindow({ ...window, timeZone: "Nowhere/Here" }, Date.UTC(2026, 2, 8, 7, 30))).toBe(false);
    expect(inNightWindow({ from: "09:00", to: "17:00", timeZone: "Asia/Bangkok" }, bangkok(5, 10))).toBe(false);
    // Exact 12h window holds at night, while any window wider than 12h fails closed even if stored earlier.
    expect(inNightWindow({ from: "20:00", to: "08:00", timeZone: "Asia/Bangkok" }, bangkok(5, 22))).toBe(true);
    expect(inNightWindow({ from: "19:59", to: "08:00", timeZone: "Asia/Bangkok" }, bangkok(5, 22))).toBe(false);
    expect(inNightWindow({ from: "00:01", to: "00:00", timeZone: "Asia/Bangkok" }, bangkok(5, 22))).toBe(false);
  });

  it("reads money words in any case", () => {
    expect(touchesMoney("REFUND")).toBe(true);
    expect(touchesMoney("Your order is on its way. Total: $250.")).toBe(true);
    expect(touchesMoney("It cost 20 EUR or €20 or £20 or 2000 yen")).toBe(true);
    expect(touchesMoney(TEXT)).toBe(false);
  });

  it("reads full-width letters and text split by an invisible character", () => {
    expect(touchesMoney("ｒｅｆｕｎｄ")).toBe(true);
    expect(touchesMoney("ＰＡＹ now")).toBe(true);
    expect(touchesMoney("re​fund")).toBe(true);
    expect(touchesMoney("ค​ืนเงิน")).toBe(true);
  });

  it("reads payment words that name no amount", () => {
    expect(touchesMoney("ส่งแล้วค่ะ บัญชี 123-4-56789-0 กสิกร")).toBe(true);
    expect(touchesMoney("Please send the deposit to this account")).toBe(true);
    expect(touchesMoney("ค่าส่ง 40")).toBe(true);
    expect(touchesMoney("มัดจำ")).toBe(true);
    expect(touchesMoney("invoice attached")).toBe(true);
  });
});

describe("settling by the allowance, through the store", () => {
  const newRequest = (over: Partial<NewApprovalRequest> = {}): NewApprovalRequest => ({
    id: "req-1",
    kind: "reply",
    options: [APPROVE, DECLINE],
    detail: detail(),
    ...over,
  });

  it("settles a covered request once, naming the allowance, and keeps the exact text in the record", async () => {
    let now = NIGHT;
    const store = new InMemoryApprovalStore({ now: () => now });
    await store.open(newRequest());
    const allowance = granted();
    const first = await settleByAllowance(store, allowance, "req-1", { running: {}, now });
    expect(first).toMatchObject({ settled: true, result: { ok: true, decision: { optionId: "send", decidedBy: "allowance:al-1", role: "owner", decidedAt: NIGHT } } });
    const record = await store.get("req-1");
    expect(record?.status).toBe("decided");
    expect(record?.request.detail).toMatchObject({ text: TEXT });
    if (record?.status === "decided") expect(allowanceIdOf(record.decision.decidedBy)).toBe("al-1");
    // Settled once: the allowance again, or a person pressing, hears who decided first.
    now += 1000;
    const again = await settleByAllowance(store, allowance, "req-1", { running: {}, now });
    expect(again).toMatchObject({ settled: false, result: { ok: false, refused: "already_decided" } });
    expect(await store.decide({ requestId: "req-1", optionId: "hold", seenRevision: 1, decidedBy: "owner-1", role: "owner" }, { running: {} })).toMatchObject({
      ok: false,
      refused: "already_decided",
      decision: { decidedBy: "allowance:al-1" },
    });
  });

  it("leaves an uncovered request waiting for a person, who can still decide it", async () => {
    const store = new InMemoryApprovalStore({ now: () => NIGHT });
    await store.open(newRequest({ detail: detail({ topic: "complaint" }) }));
    expect(await settleByAllowance(store, granted(), "req-1", { running: {}, now: NIGHT })).toEqual({ settled: false, reason: "not_order_status" });
    expect((await store.get("req-1"))?.status).toBe("pending");
    expect(await store.decide({ requestId: "req-1", optionId: "hold", seenRevision: 1, decidedBy: "helper-1", role: "helper" }, { running: {} })).toMatchObject({
      ok: true,
    });
  });

  it("leaves a request waiting once the owner revoked, even mid-night", async () => {
    const store = new InMemoryApprovalStore({ now: () => NIGHT });
    await store.open(newRequest());
    const revoked = revokeAllowance(granted(), NIGHT - 60_000);
    expect(await settleByAllowance(store, revoked, "req-1", { running: {}, now: NIGHT })).toEqual({ settled: false, reason: "revoked" });
    expect((await store.get("req-1"))?.status).toBe("pending");
  });

  it("meets every rule a press meets: a request from an ended turn is refused by the store", async () => {
    const store = new InMemoryApprovalStore({ now: () => NIGHT });
    await store.open(newRequest({ turnId: "turn-1" }));
    expect(await settleByAllowance(store, granted(), "req-1", { running: { turnId: "turn-2" }, now: NIGHT })).toEqual({
      settled: false,
      result: { ok: false, refused: "superseded", reason: "turn_ended" },
    });
    expect((await store.get("req-1"))?.status).toBe("pending");
  });

  it("meets every rule a press meets: an expired request is refused by the store", async () => {
    const store = new InMemoryApprovalStore({ now: () => NIGHT });
    await store.open(newRequest({ expiresAt: NIGHT }));
    expect(await settleByAllowance(store, granted(), "req-1", { running: {}, now: NIGHT })).toMatchObject({
      settled: false,
      result: { ok: false, refused: "expired" },
    });
  });

  it("answers a withdrawn or unknown request without settling anything", async () => {
    const store = new InMemoryApprovalStore({ now: () => NIGHT });
    expect(await settleByAllowance(store, granted(), "nope", { running: {}, now: NIGHT })).toEqual({ settled: false, result: { ok: false, refused: "not_found" } });
    await store.open(newRequest());
    await store.withdraw("req-1");
    expect(await settleByAllowance(store, granted(), "req-1", { running: {}, now: NIGHT })).toEqual({
      settled: false,
      result: { ok: false, refused: "superseded", reason: "withdrawn" },
    });
  });

  it("names a person's decision as no allowance's", () => {
    expect(allowanceIdOf("owner-1")).toBeNull();
    expect(deciderOf(granted())).toBe("allowance:al-1");
  });
});
