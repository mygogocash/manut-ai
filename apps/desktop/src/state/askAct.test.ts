// What an ask's event says its yes does, beside the words (item 380b): how they go out ("Send on LINE") and the sum it pays. The card
// names both, so a value the runtime no longer says must go from the item, by every way one ask reaches it.
import { describe, expect, it } from "vitest";
import type { BridgeEvent } from "../lib/protocol";
import { initialState, reduce, type AppState, type ApprovalItem } from "./store";

const BOT = "nam";
const opened = (): AppState => reduce(initialState(), { type: "chat.opened", bot: BOT, res: { session_id: BOT, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: 1 });
const ask = (more: Record<string, unknown> = {}): BridgeEvent =>
  ({ event: "approval.request", bot: BOT, request_id: "r1", title: "Pay the printer", command: "Pay the printer", choices: ["once", "deny"], kind: "money", ...more }) as unknown as BridgeEvent;
const tell = (s: AppState, more: Record<string, unknown> = {}): AppState => reduce(s, { type: "event", ev: ask(more), now: 2000 });
const card = (s: AppState) => s.chats[BOT].items.find((i): i is ApprovalItem => i.kind === "approval")!;
const said = (s: AppState) => ({ how: card(s).how, amountSatang: card(s).amountSatang });
const NOTHING = { how: undefined, amountSatang: undefined };

const BOTH = { how: "Bank transfer", amount_satang: 148_000 };

describe("a new ask", () => {
  it("keeps how it goes and the sum its yes pays", () => {
    expect(said(tell(opened(), BOTH))).toEqual({ how: "Bank transfer", amountSatang: 148_000 });
    expect(said(tell(opened()))).toEqual(NOTHING);
    expect(said(tell(opened(), { how: "" }))).toEqual(NOTHING);
  });

  it.each([1, 148_000, Number.MAX_SAFE_INTEGER])("takes the sum %s", (amount_satang) => {
    expect(card(tell(opened(), { amount_satang })).amountSatang).toBe(amount_satang);
  });

  it.each([0, -148_000, 1480.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "148000", "1,480.00", null, true, [148_000]])(
    "leaves out the sum %o, which is no whole number of satang above zero",
    (amount_satang) => {
      expect("amountSatang" in card(tell(opened(), { amount_satang }))).toBe(false);
    },
  );
});

describe("the same ask in new words", () => {
  const first = () => tell(opened(), { words: "First.", revision: 1, ...BOTH });

  it("takes what the later revision says, and drops what it no longer does", () => {
    expect(said(tell(first(), { words: "Second.", revision: 2, how: "By hand", amount_satang: 90_000 }))).toEqual({ how: "By hand", amountSatang: 90_000 });
    expect(said(tell(first(), { words: "Second.", revision: 2 }))).toEqual(NOTHING);
  });

  it("keeps both through the reply to a Change, which carries only the words", () => {
    const s = reduce(first(), { type: "approval.revised", bot: BOT, request_id: "r1", revision: 2, words: "Second.", command: "Second." });
    expect(card(s).words).toBe("Second.");
    expect(said(s)).toEqual({ how: "Bank transfer", amountSatang: 148_000 });
  });

  it("takes neither from an older revision, nor once it is settled", () => {
    const later = tell(first(), { words: "Third.", revision: 3, ...BOTH });
    expect(said(tell(later, { words: "Second.", revision: 2, how: "By hand", amount_satang: 1 }))).toEqual({ how: "Bank transfer", amountSatang: 148_000 });
    const settled = reduce(first(), { type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once" });
    expect(said(tell(settled, { words: "Second.", revision: 2, how: "By hand", amount_satang: 1 }))).toEqual({ how: "Bank transfer", amountSatang: 148_000 });
  });
});

describe("the same ask told again", () => {
  it("takes a new sum and a new way, drops the ones it no longer says, and changes nothing when nothing changed", () => {
    const s = tell(opened(), BOTH);
    expect(said(tell(s, { ...BOTH, amount_satang: 90_000 }))).toEqual({ how: "Bank transfer", amountSatang: 90_000 });
    expect(said(tell(s, { ...BOTH, how: "By hand" }))).toEqual({ how: "By hand", amountSatang: 148_000 });
    expect(said(tell(s))).toEqual(NOTHING);
    expect(card(tell(s, BOTH))).toBe(card(s));
  });

  it("is left as it was once it is settled", () => {
    const settled = reduce(tell(opened(), BOTH), { type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once" });
    expect(said(tell(settled, { amount_satang: 1 }))).toEqual({ how: "Bank transfer", amountSatang: 148_000 });
  });

  it("rewords title, command, and how together while waiting, and keeps them once settled or expired (item 380e)", () => {
    const s = tell(opened(), { title: "Untitled", command: 'Send on LINE: "Hello"', how: "Send on LINE" });
    const reworded = tell(s, { title: "ไม่มีชื่อ", command: 'ส่งทาง LINE: "Hello"', how: "ส่งทาง LINE" });
    expect(card(reworded)).toMatchObject({ title: "ไม่มีชื่อ", command: 'ส่งทาง LINE: "Hello"', how: "ส่งทาง LINE" });

    const settled = reduce(s, { type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once" });
    expect(card(tell(settled, { title: "ไม่มีชื่อ", command: 'ส่งทาง LINE: "Hello"', how: "ส่งทาง LINE" }))).toMatchObject({
      title: "Untitled",
      command: 'Send on LINE: "Hello"',
      how: "Send on LINE",
    });

    const expired = reduce(s, { type: "event", ev: { event: "prompt.expired", bot: BOT, request_id: "r1", reason: "timeout" }, now: 3000 });
    expect(card(tell(expired, { title: "ไม่มีชื่อ", command: 'ส่งทาง LINE: "Hello"', how: "ส่งทาง LINE" }))).toMatchObject({
      title: "Untitled",
      command: 'Send on LINE: "Hello"',
      how: "Send on LINE",
    });
  });
});

describe("an ask from one of several shops", () => {
  const shop = { id: "s1", name: "Northlight Studio", owner: "Fon", role: "owner" };

  it("carries both, and drops them when the shop's next read does not say them", () => {
    const s = tell(opened(), { shop, ...BOTH });
    expect(said(s)).toEqual({ how: "Bank transfer", amountSatang: 148_000 });
    expect(said(tell(s, { shop, how: "By hand", amount_satang: 90_000 }))).toEqual({ how: "By hand", amountSatang: 90_000 });
    expect(said(tell(s, { shop }))).toEqual(NOTHING);
  });

  it("rewords title, command, and how together while waiting (item 380e)", () => {
    const s = tell(opened(), { shop, title: "Ton asks to add the books", command: "Add the books", how: "Send on LINE" });
    const reworded = tell(s, { shop, title: "Ton ขอเพิ่มบัญชี", command: "เพิ่มบัญชี", how: "ส่งทาง LINE" });
    expect(card(reworded)).toMatchObject({ title: "Ton ขอเพิ่มบัญชี", command: "เพิ่มบัญชี", how: "ส่งทาง LINE" });
  });
});
