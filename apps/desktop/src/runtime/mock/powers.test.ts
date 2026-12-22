// A member's power set to Never in Practice (item 237m): the runtime keeps the choice by workspace and member, `decide` reads it as
// the member's ask would be made, so a Never makes no ask and does nothing, and the choice outlives a restart of the app.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BridgeEvent } from "../../lib/protocol";
import { MockHost, MockRuntime } from "./index";
import { MAX_POWERS_RECORD, PRACTICE_POWERS_KEY } from "./powers";
import { HELPED_SHOP, OWN_SHOP } from "./shops";

const T0 = 1_800_000_000;

/** A store of its own for each test, as `localStorage` is across the app's runs. */
function memoryStore(start: Record<string, string> = {}) {
  const items = new Map(Object.entries(start));
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
  };
}

async function open(store: Pick<Storage, "getItem" | "setItem"> | undefined = memoryStore()) {
  const host = new MockHost({ now: () => T0, powersStore: store });
  const rt = new MockRuntime(host);
  const events: BridgeEvent[] = [];
  rt.onAny((e) => events.push(e));
  await rt.connect();
  return { rt, host, events };
}

const asks = (events: BridgeEvent[]) => events.filter((e) => e.event === "approval.request");
const said = (events: BridgeEvent[]) => events.flatMap((e) => (e.event === "message" ? [e.text] : []));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a member's power set to Never in Practice", () => {
  it("makes no ask and does nothing, and Asks first brings the ask back", async () => {
    const { rt, events } = await open();
    expect(await rt.request("team.powers", { member: "nam", shop: OWN_SHOP })).toEqual({ member: "nam", never: [] });
    expect(await rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never", shop: OWN_SHOP })).toEqual({ member: "nam", never: ["reply_customers"] });

    await rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(asks(events)).toEqual([]);
    expect(events.some((e) => e.event === "tool.start")).toBe(false);
    expect(said(events)).toEqual([expect.stringContaining('"Reply to customers" is set to Never for me')]);
    expect(events.filter((e) => e.event === "turn.end")).toEqual([expect.objectContaining({ outcome: "done" })]);

    expect(await rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "ask" })).toEqual({ member: "nam", never: [] });
    await rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    expect(asks(events)).toHaveLength(1);
  });

  it("reads the choice as the ask is made, not when the message was sent", async () => {
    const { rt, events } = await open();
    await rt.request("chat.send", { bot: "pim", text: "/approve" });
    await vi.advanceTimersByTimeAsync(150);
    await rt.request("team.setPower", { member: "pim", power: "publish_posts", answer: "never" });
    await vi.advanceTimersByTimeAsync(400);
    expect(asks(events)).toEqual([]);
  });

  it("is kept after the app starts again, for the person's own workspace", async () => {
    const store = memoryStore();
    const first = await open(store);
    await first.rt.request("team.setPower", { member: "ton", power: "send_books", answer: "never" });
    first.rt.close();

    const again = await open(store);
    expect(await again.rt.request("team.powers", { member: "ton" })).toEqual({ member: "ton", never: ["send_books"] });
    await again.rt.request("chat.send", { bot: "ton", text: "/approve" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(asks(again.events)).toEqual([]);
  });

  it("reads an unreadable or too long record as Asks first, never as Allowed", async () => {
    const tooLong = JSON.stringify({ [OWN_SHOP]: { nam: { never: ["reply_customers"] }, pad: "x".repeat(MAX_POWERS_RECORD) } });
    for (const raw of ["{not json", "[]", JSON.stringify({ [OWN_SHOP]: "nam" }), tooLong]) {
      const { rt, events } = await open(memoryStore({ [PRACTICE_POWERS_KEY]: raw }));
      expect(await rt.request("team.powers", { member: "nam" })).toEqual({ member: "nam", never: [] });
      await rt.request("chat.send", { bot: "nam", text: "/approve" });
      await vi.advanceTimersByTimeAsync(400);
      expect(asks(events), raw.slice(0, 20)).toHaveLength(1);
      rt.close();
    }
    // the limit itself is read
    const atLimit = JSON.stringify({ [OWN_SHOP]: { nam: { never: ["reply_customers"] } } });
    const padded = atLimit.slice(0, -1) + `,"other":{"pad":"${"x".repeat(MAX_POWERS_RECORD - atLimit.length - 19)}"}}`;
    expect(padded.length).toBe(MAX_POWERS_RECORD);
    const { rt } = await open(memoryStore({ [PRACTICE_POWERS_KEY]: padded }));
    expect(await rt.request("team.powers", { member: "nam" })).toEqual({ member: "nam", never: ["reply_customers"] });
  });

  it("refuses a write that would make the record too long to read back, and keeps the one it has", async () => {
    const base = JSON.stringify({ [OWN_SHOP]: { nam: { never: ["reply_customers"] } } });
    const raw = base.slice(0, -1) + `,"other":{"pad":"${"x".repeat(MAX_POWERS_RECORD - base.length - 19)}"}}`;
    expect(raw.length).toBe(MAX_POWERS_RECORD);
    const store = memoryStore({ [PRACTICE_POWERS_KEY]: raw });
    const { rt } = await open(store);
    await expect(rt.request("team.setPower", { member: "ton", power: "send_books", answer: "never" })).rejects.toMatchObject({ code: "unavailable" });
    expect(store.items.get(PRACTICE_POWERS_KEY)).toBe(raw);
    expect(await rt.request("team.powers", { member: "nam" })).toEqual({ member: "nam", never: ["reply_customers"] });
  });

  it("never takes Allowed for a write, nor a read set to Never, nor a member it does not choose for", async () => {
    const store = memoryStore();
    const { rt } = await open(store);
    await expect(rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "allowed" as "ask" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(rt.request("team.setPower", { member: "nam", power: "read_orders", answer: "never" })).rejects.toMatchObject({ code: "not_offered" });
    await expect(rt.request("team.setPower", { member: "kit", power: "run_command", answer: "never" })).rejects.toMatchObject({ code: "not_found" });
    await expect(rt.request("team.setPower", { member: "constructor", power: "x", answer: "never" })).rejects.toMatchObject({ code: "not_found" });
    expect(store.items.size).toBe(0);
  });

  it("is the owner's: a helper's workspace refuses it, and a request for another workspace is refused", async () => {
    const { rt } = await open();
    await expect(rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never", shop: HELPED_SHOP })).rejects.toMatchObject({ code: "shop_moved" });
    await rt.request("shops.switch", { shop: HELPED_SHOP });
    await expect(rt.request("team.powers", { member: "nam" })).rejects.toMatchObject({ code: "not_owner" });
    await expect(rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never" })).rejects.toMatchObject({ code: "not_owner" });
  });

  it("is kept by workspace: a workspace made in Practice has its own choices, for the run only", async () => {
    const store = memoryStore();
    const { rt } = await open(store);
    const made = await (rt.request as unknown as (op: string, p: unknown) => Promise<{ shop: { id: string } }>)("shops.make", { name: "Khao Hom", ownerName: "Dao", template: "food" });
    await vi.advanceTimersByTimeAsync(50);
    expect((await rt.request("shops.list", {})).current).toBe(made.shop.id);
    await rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never" });
    expect(store.items.size).toBe(0);
    await rt.request("shops.switch", { shop: OWN_SHOP });
    expect(await rt.request("team.powers", { member: "nam" })).toEqual({ member: "nam", never: [] });
  });

  it("refuses with nothing changed when the computer will not keep it", async () => {
    const store = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    const { rt } = await open(store);
    await expect(rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never" })).rejects.toMatchObject({ code: "unavailable" });
    expect(await rt.request("team.powers", { member: "nam" })).toEqual({ member: "nam", never: [] });
  });
});

describe("an ask waiting when its power is set to Never", () => {
  it("is withdrawn, so no answer can approve it, and nothing is done", async () => {
    const { rt, events } = await open();
    await rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const [ask] = asks(events);
    if (ask?.event !== "approval.request") throw new Error("no ask");
    await rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never" });
    expect(events.filter((e) => e.event === "prompt.expired")).toEqual([expect.objectContaining({ request_id: ask.request_id, reason: "cancelled" })]);
    await expect(rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "once" })).rejects.toMatchObject({ code: "not_found" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(events.some((e) => e.event === "tool.start")).toBe(false);
    expect(said(events).some((m) => m.includes("Practice: simulated approval") || m.startsWith("Sent the reply"))).toBe(false);
    // a second Never changes nothing and withdraws nothing again
    await rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never" });
    expect(events.filter((e) => e.event === "prompt.expired")).toHaveLength(1);
  });

  it("is refused when answered yes after a Never set in another window, and a no is taken as usual", async () => {
    const store = memoryStore();
    const here = await open(store);
    const there = await open(store);
    await here.rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const [ask] = asks(here.events);
    if (ask?.event !== "approval.request") throw new Error("no ask");
    await there.rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never" });
    await expect(here.rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "always" })).rejects.toMatchObject({ code: "never" });
    expect(here.events.filter((e) => e.event === "prompt.expired")).toEqual([expect.objectContaining({ request_id: ask.request_id, reason: "cancelled" })]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(here.events.some((e) => e.event === "tool.start")).toBe(false);

    // A no needs no power, so it settles as it always has.
    await there.rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "ask" });
    await here.rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const second = asks(here.events)[1];
    if (second?.event !== "approval.request") throw new Error("no second ask");
    await there.rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never" });
    await here.rt.request("approval.respond", { bot: "nam", request_id: second.request_id, choice: "deny" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(here.events.filter((e) => e.event === "turn.end").at(-1)).toMatchObject({ outcome: "interrupted" });
  });

  it("keeps an ask withdrawn by a Never in another window withdrawn after Asks first is chosen again, and still brings new asks (CodeRabbit on #852)", async () => {
    const store = memoryStore();
    const here = await open(store);
    const there = await open(store);
    await here.rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const [ask] = asks(here.events);
    if (ask?.event !== "approval.request") throw new Error("no ask");
    // the other window sets Never and then Asks first again, before this window's ask is answered
    await there.rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "never" });
    await there.rt.request("team.setPower", { member: "nam", power: "reply_customers", answer: "ask" });
    await expect(here.rt.request("approval.respond", { bot: "nam", request_id: ask.request_id, choice: "once" })).rejects.toMatchObject({ code: "never" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(here.events.some((e) => e.event === "tool.start")).toBe(false);
    // Asks first lets a new ask be made, and that one can be approved
    await here.rt.request("chat.send", { bot: "nam", text: "/approve" });
    await vi.advanceTimersByTimeAsync(400);
    const fresh = asks(here.events)[1];
    if (fresh?.event !== "approval.request") throw new Error("no new ask");
    await here.rt.request("approval.respond", { bot: "nam", request_id: fresh.request_id, choice: "once" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(here.events.some((e) => e.event === "tool.start")).toBe(true);
  });
});
