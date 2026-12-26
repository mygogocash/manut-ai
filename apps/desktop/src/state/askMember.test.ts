// Who asks (item 381a): the live service raises every request in Manut's chat and says which member it is from, by id beside the name
// the card shows. A member's row and My team put the ask on that member, so an id the runtime no longer says must go from the item, by
// every way one ask reaches it, and a name alone never stands in for one.
import { describe, expect, it } from "vitest";
import type { BridgeEvent } from "../lib/protocol";
import { initialState, reduce, type AppState, type ApprovalItem } from "./store";

const BOT = "buddy";
const shop = { id: "s1", name: "Northlight Studio", owner: "Fon", role: "owner" };
const opened = (): AppState => reduce(initialState(), { type: "chat.opened", bot: BOT, res: { session_id: BOT, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: 1 });
const ask = (more: Record<string, unknown>): BridgeEvent =>
  ({ event: "approval.request", bot: BOT, request_id: "r1", title: "", command: "Send on LINE", choices: ["once", "deny"], kind: "reply", ...more }) as unknown as BridgeEvent;
const tell = (s: AppState, more: Record<string, unknown> = {}): AppState => reduce(s, { type: "event", ev: ask(more), now: 2000 });
const card = (s: AppState) => s.chats[BOT].items.find((i): i is ApprovalItem => i.kind === "approval")!;
const who = (s: AppState) => ({ member: card(s).member, memberId: card(s).memberId });

describe("a question", () => {
  const question = (more: Record<string, unknown>): BridgeEvent => ({ event: "clarify.request", bot: BOT, request_id: "q1", question: "When are you open?", ...more }) as unknown as BridgeEvent;
  const about = (more: Record<string, unknown>) => {
    const item = reduce(opened(), { type: "event", ev: question(more), now: 2000 }).chats[BOT].items.find((i) => i.kind === "clarify")!;
    return "shopId" in item ? item.shopId : "none";
  };

  it("keeps the workspace it is about, when the runtime names one", () => {
    expect(about({ shop_id: "s1" })).toBe("s1");
    expect(about({})).toBe("none");
  });
});

describe.each([
  ["an ask of the one workspace", {}],
  ["an ask from one of several workspaces", { shop }],
])("%s", (_, more) => {
  it("keeps which member asks, beside the name they go by", () => {
    expect(who(tell(opened(), { ...more, member: "Nong Nam", member_id: "nam" }))).toEqual({ member: "Nong Nam", memberId: "nam" });
  });

  it("names nobody by id when the runtime gives the name alone", () => {
    expect("memberId" in card(tell(opened(), { ...more, member: "Nam" }))).toBe(false);
  });

  it("takes who asks from the ask told again: a new name, another member, and nobody once the team no longer lists them", () => {
    const s = tell(opened(), { ...more, member: "Nam", member_id: "nam" });
    expect(who(tell(s, { ...more, member: "Nong Nam", member_id: "nam" }))).toEqual({ member: "Nong Nam", memberId: "nam" });
    expect(who(tell(s, { ...more, member: "Nam", member_id: "pim" }))).toEqual({ member: "Nam", memberId: "pim" });
    const left = tell(s, { ...more, member: "Nam" });
    expect(who(left)).toEqual({ member: "Nam", memberId: undefined });
    expect("memberId" in card(left)).toBe(false);
  });

  it("is left as it was once it is settled", () => {
    const settled = reduce(tell(opened(), { ...more, member: "Nam", member_id: "nam" }), { type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once" });
    expect(who(tell(settled, { ...more, member: "Pim", member_id: "pim" }))).toEqual({ member: "Nam", memberId: "nam" });
  });
});
