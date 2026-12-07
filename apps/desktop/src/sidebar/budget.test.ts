// What feeds the side menu's budget pill (budget.ts, item 247b): the figures of the workspace shown and nothing else, the newest
// read winning over a slow older one, any failure drawing no pill, and the refresh key that moves when a turn reports a cost.
import { describe, expect, it } from "vitest";
import type { ShopBudget } from "../runtime/budget";
import { BudgetReads, spentKey } from "./budget";
import type { Budget } from "./Sidebar";

const month = (shop: string, spentSatang = 18_600): ShopBudget => ({ shop, month: "2026-12", spentSatang, capSatang: 30_000 });

/** A read whose answer the test lets land when it chooses. */
function deferred() {
  const asks: { resolve: (b: ShopBudget) => void; reject: (e: unknown) => void }[] = [];
  const ask = () => new Promise<ShopBudget>((resolve, reject) => asks.push({ resolve, reject }));
  return { asks, reads: new BudgetReads(ask) };
}

describe("the pill's reads", () => {
  it("shows the spend and cap of the workspace shown, and nothing for an answer of another", async () => {
    const shown: (Budget | null)[] = [];
    const { asks, reads } = deferred();
    const a = reads.read("pilot:a", (b) => shown.push(b));
    asks[0]!.resolve(month("pilot:a"));
    await a;
    const b = reads.read("pilot:b", (b) => shown.push(b));
    asks[1]!.resolve(month("pilot:a"));
    await b;
    expect(shown).toEqual([{ spentSatang: 18_600, capSatang: 30_000 }, null]);
  });

  it("drops a slow older answer, so the newest read is what shows", async () => {
    const shown: (Budget | null)[] = [];
    const { asks, reads } = deferred();
    const old = reads.read("pilot:a", (b) => shown.push(b));
    const now = reads.read("pilot:a", (b) => shown.push(b));
    asks[1]!.resolve(month("pilot:a", 20_000));
    await now;
    asks[0]!.resolve(month("pilot:a", 1));
    await old;
    expect(shown).toEqual([{ spentSatang: 20_000, capSatang: 30_000 }]);
  });

  it("draws no pill when the read is refused or fails, rather than keeping an old figure", async () => {
    const shown: (Budget | null)[] = [];
    const { asks, reads } = deferred();
    const r = reads.read("pilot:a", (b) => shown.push(b));
    asks[0]!.reject({ code: "owner_only", message: "x" });
    await r;
    expect(shown).toEqual([null]);
  });
});

describe("when to read again", () => {
  it("adds up the satang every chat's turns reported, and leaves out chats that reported tokens alone", () => {
    expect(spentKey({})).toBe(0);
    expect(spentKey({ nam: { spent: { turns: 2, costSatang: 5 } }, pim: { spent: { turns: 1, tokens: 900 } }, ton: {} })).toBe(5);
  });
});
