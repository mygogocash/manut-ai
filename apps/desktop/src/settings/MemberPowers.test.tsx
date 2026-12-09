// @vitest-environment jsdom
// "What {name} may do" on a member's page (item 237m, MemberPowers.tsx and powerRules.ts): a write chooses Asks first or Never and
// never Allowed, a runtime that keeps no choice shows none, a failed read is not shown as nothing set to Never, a refused change
// leaves things as they were, a lost one is read again and never sent twice, a helper sees nothing, and a late answer for another
// member changes nothing.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { MemberPowers as Powers } from "../runtime/mission";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";
import { getStore } from "../state/store";
import { MemberPowers } from "./MemberPowers";
import { changePower } from "./powerRules";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

type Call = { op: string; params: Record<string, unknown> };
/** A runtime stand-in whose every answer the test gives, in the order it chooses. */
function fakeClient() {
  const calls: Call[] = [];
  const waiting: { op: string; params: Record<string, unknown>; ok: (v: unknown) => void; no: (e: unknown) => void }[] = [];
  const client = {
    request: (op: string, params: Record<string, unknown> = {}) =>
      new Promise((ok, no) => {
        calls.push({ op, params });
        waiting.push({ op, params, ok, no });
      }),
  };
  const next = (op: string) => {
    const i = waiting.findIndex((w) => w.op === op);
    if (i < 0) throw new Error(`nothing waits for ${op}`);
    return waiting.splice(i, 1)[0]!;
  };
  return { client: client as never, calls, next, waiting };
}

const powers = (member: string, never: string[] = []): Powers => ({ member, never });

describe("a member's powers on its page (item 237m)", () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(async () => {
    setLang("en");
    vi.stubGlobal("localStorage", memoryStorage());
    await getStore().actions.init();
    await getStore().actions.switchShop(OWN_SHOP);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    act(() => root.unmount());
    host.remove();
    await getStore().actions.switchShop(OWN_SHOP);
    vi.unstubAllGlobals();
  });

  const select = (id: string) => host.querySelector<HTMLSelectElement>(`[data-testid="power-${id}-answer"]`);
  const pick = (id: string, value: string) =>
    act(() => {
      const el = select(id)!;
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });

  it("offers Asks first and Never for a write, never Allowed, and keeps a read Allowed", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    expect(f.calls).toEqual([{ op: "team.powers", params: { member: "nam", shop: OWN_SHOP } }]);
    f.next("team.powers").ok(powers("nam"));
    await flush();
    const reply = select("reply_customers")!;
    expect(reply.tagName).toBe("SELECT");
    expect(reply.value).toBe("ask");
    expect([...reply.options].map((o) => [o.value, o.disabled, o.textContent])).toEqual([
      ["allowed", true, "Allowed"],
      ["ask", false, "Asks first"],
      ["never", false, "Never"],
    ]);
    expect(reply.getAttribute("aria-label")).toBe("Reply to customers");
    // a read is not a choice today
    expect(select("read_orders")!.tagName).toBe("SPAN");
    expect(select("read_orders")!.textContent).toBe("Allowed");
  });

  it("sets Never and back to Asks first, each sent once for the workspace shown, and shows only what the runtime answered", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    f.next("team.powers").ok(powers("nam"));
    await flush();
    pick("reply_customers", "never");
    expect(f.calls.at(-1)).toEqual({ op: "team.setPower", params: { member: "nam", power: "reply_customers", answer: "never", shop: OWN_SHOP } });
    // while it is out the selects are held, keeping their focus, and a second change is not sent
    expect(select("reply_customers")!.getAttribute("aria-disabled")).toBe("true");
    pick("place_orders", "never");
    expect(f.calls.filter((c) => c.op === "team.setPower")).toHaveLength(1);
    expect(select("place_orders")!.value).toBe("ask");
    f.next("team.setPower").ok(powers("nam", ["reply_customers"]));
    await flush();
    expect(select("reply_customers")!.value).toBe("never");
    expect(select("reply_customers")!.getAttribute("aria-disabled")).toBe("false");

    pick("reply_customers", "ask");
    f.next("team.setPower").ok(powers("nam"));
    await flush();
    expect(select("reply_customers")!.value).toBe("ask");
    expect(f.calls.filter((c) => c.op === "team.setPower")).toHaveLength(2);
  });

  it("leaves the power as it was, with the runtime's words, when a change is refused", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    f.next("team.powers").ok(powers("nam"));
    await flush();
    pick("reply_customers", "never");
    f.next("team.setPower").no({ code: "not_owner", message: "Only the owner chooses what a member may do." });
    await flush();
    expect(select("reply_customers")!.value).toBe("ask");
    expect(host.querySelector('[data-testid="power-reply_customers"]')!.textContent).toContain("Only the owner chooses what a member may do.");
    expect(host.querySelector('[role="status"]')!.textContent).toBe("Only the owner chooses what a member may do.");
  });

  it("shows nothing where the runtime keeps no choice, and a failed read is not shown as nothing set to Never", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    f.next("team.powers").no({ code: "unknown_op", message: "no such op" });
    await flush();
    expect(host.innerHTML).toBe("");

    const g = fakeClient();
    act(() => root.render(<MemberPowers member="pim" name="Pim" client={g.client} />));
    g.next("team.powers").no({ code: "unavailable", message: "down" });
    await flush();
    expect(host.querySelector('[data-testid="member-powers-failed"]')!.textContent).toContain("Couldn't read what Pim may do.");
    expect(select("publish_posts")).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="member-powers-failed"] button')!.click());
    g.next("team.powers").ok(powers("pim", ["publish_posts"]));
    await flush();
    expect(select("publish_posts")!.value).toBe("never");
  });

  it("says a failed read in its polite status region as well", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="pim" name="Pim" client={f.client} />));
    f.next("team.powers").no({ code: "unavailable", message: "down" });
    await flush();
    expect(host.querySelector('[role="status"]')!.textContent).toBe("Couldn't read what Pim may do.");
  });

  it("reads again when the window is focused again, and shows a choice made in another window", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    f.next("team.powers").ok(powers("nam", ["reply_customers"]));
    await flush();
    expect(select("reply_customers")!.value).toBe("never");
    // another window chooses Asks first; this one learns of it on coming back, with no flash of loading
    act(() => void window.dispatchEvent(new Event("focus")));
    f.next("team.powers").ok(powers("nam"));
    await flush();
    expect(select("reply_customers")!.value).toBe("ask");
    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("drops an older refresh that lands after a newer one, and one that lands while a change of ours is out", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    f.next("team.powers").ok(powers("nam"));
    await flush();
    act(() => void window.dispatchEvent(new Event("focus")));
    act(() => void window.dispatchEvent(new Event("focus")));
    const older = f.next("team.powers");
    const newer = f.next("team.powers");
    newer.ok(powers("nam", ["reply_customers"]));
    await flush();
    older.ok(powers("nam"));
    await flush();
    expect(select("reply_customers")!.value).toBe("never");
    // a refresh answered after our own change was sent changes nothing
    act(() => void window.dispatchEvent(new Event("focus")));
    const slow = f.next("team.powers");
    pick("place_orders", "never");
    f.next("team.setPower").ok(powers("nam", ["reply_customers", "place_orders"]));
    await flush();
    slow.ok(powers("nam"));
    await flush();
    expect(select("place_orders")!.value).toBe("never");
  });

  it("drops a late answer for the member shown before", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    const namRead = f.next("team.powers");
    act(() => root.render(<MemberPowers member="ton" name="Ton" client={f.client} />));
    f.next("team.powers").ok(powers("ton"));
    await flush();
    // Nam's read fails last, and Ton's page keeps Ton's powers rather than say they could not be read
    namRead.no({ code: "unavailable", message: "down" });
    await flush();
    expect(host.querySelector('[data-testid="member-powers-failed"]')).toBeNull();
    expect(select("send_books")!.value).toBe("ask");
  });

  it("drops a late change for the member shown before", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="ton" name="Ton" client={f.client} />));
    f.next("team.powers").ok(powers("ton"));
    await flush();
    pick("send_books", "never");
    const change = f.next("team.setPower");
    act(() => root.render(<MemberPowers member="pim" name="Pim" client={f.client} />));
    f.next("team.powers").ok(powers("pim"));
    await flush();
    change.no({ code: "not_owner", message: "Only the owner chooses what a member may do." });
    await flush();
    expect(host.querySelector('[role="status"]')!.textContent).toBe("");
    expect(select("publish_posts")!.getAttribute("aria-disabled")).toBe("false");
  });

  it("drops a late read for the workspace shown before", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    const ownRead = f.next("team.powers");
    await act(() => getStore().actions.switchShop(HELPED_SHOP));
    await act(() => getStore().actions.switchShop(OWN_SHOP));
    const again = f.next("team.powers");
    expect(again.params).toEqual({ member: "nam", shop: OWN_SHOP });
    again.ok(powers("nam"));
    await flush();
    ownRead.ok(powers("nam", ["reply_customers"]));
    await flush();
    expect(select("reply_customers")!.value).toBe("ask");
  });

  it("says when a change could not be confirmed, shows no answer as chosen, and moves the focus to Try again", async () => {
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    f.next("team.powers").ok(powers("nam"));
    await flush();
    act(() => select("reply_customers")!.focus());
    pick("reply_customers", "never");
    f.next("team.setPower").no({ code: "disconnected", message: "gone" });
    await flush();
    f.next("team.powers").no({ code: "disconnected", message: "gone" });
    await flush();
    expect(select("reply_customers")).toBeNull();
    const failed = host.querySelector('[data-testid="member-powers-failed"]')!;
    expect(failed.textContent).toContain("Couldn't confirm whether that changed.");
    expect(document.activeElement).toBe(failed.querySelector("button"));
    // Try again reads, and never sends the change again
    act(() => failed.querySelector<HTMLButtonElement>("button")!.click());
    expect(document.activeElement).toBe(host.querySelector('[data-testid="member-powers"]'));
    f.next("team.powers").ok(powers("nam", ["reply_customers"]));
    await flush();
    expect(select("reply_customers")!.value).toBe("never");
    expect(f.calls.filter((c) => c.op === "team.setPower")).toHaveLength(1);
  });

  it("shows a helper nothing and asks the runtime nothing", async () => {
    await getStore().actions.switchShop(HELPED_SHOP);
    const f = fakeClient();
    act(() => root.render(<MemberPowers member="nam" name="Nam" client={f.client} />));
    await flush();
    expect(host.innerHTML).toBe("");
    expect(f.calls).toEqual([]);
  });
});

describe("a change whose answer was lost", () => {
  const client = (answers: Record<string, () => unknown>) => {
    const calls: string[] = [];
    return {
      calls,
      request: (op: string) => {
        calls.push(op);
        try {
          return Promise.resolve(answers[op]!());
        } catch (e) {
          return Promise.reject(e);
        }
      },
    } as never as { calls: string[]; request: never };
  };

  it("is read again, never sent again, and the read decides the outcome", async () => {
    const lost = () => { throw { code: "disconnected" }; };
    const landed = client({ "team.setPower": lost, "team.powers": () => powers("nam", ["reply_customers"]) });
    expect(await changePower(landed, "nam", OWN_SHOP, "reply_customers", "never")).toEqual({ kind: "done", never: ["reply_customers"] });
    expect(landed.calls).toEqual(["team.setPower", "team.powers"]);

    const missed = client({ "team.setPower": lost, "team.powers": () => powers("nam") });
    expect(await changePower(missed, "nam", OWN_SHOP, "reply_customers", "never")).toMatchObject({ kind: "refused", never: [] });

    const unknown = client({ "team.setPower": lost, "team.powers": lost });
    expect(await changePower(unknown, "nam", OWN_SHOP, "reply_customers", "never")).toEqual({ kind: "unsure" });
    expect(unknown.calls).toEqual(["team.setPower", "team.powers"]);
  });
});
