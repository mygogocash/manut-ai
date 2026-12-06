import { describe, expect, it } from "vitest";
import { formLife, removalAsk, type RemovalCalls } from "./automationRemoval";

function calls(over: Partial<RemovalCalls> = {}) {
  const log: unknown[][] = [];
  const c: RemovalCalls = {
    routineList: async () => ({ shop: "shop-a" }),
    routineRemoval: async (shop, routine, name) => {
      log.push(["removal", shop, routine, name]);
      return { id: "ap-1", revision: 1 };
    },
    routineRemovalDecision: async (shop, approval, approve) => {
      log.push(["decision", shop, approval.id, approve]);
      return {};
    },
    ...over,
  };
  return { c, log };
}

describe("the Automations page's Delete question on Connected", () => {
  it("opens the exact ask when it is made, naming the routine's id and the name the owner saw, and settles nothing", async () => {
    const { c, log } = calls();
    removalAsk(c, "rt-0003-books", "The books");
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(log).toEqual([["removal", "shop-a", "rt-0003-books", "The books"]]);
  });

  it("settles yes only on the destructive press, once, and the same yes serves a retry", async () => {
    const { c, log } = calls();
    const ask = removalAsk(c, "rt-1", "Brief");
    expect(await ask.approve()).toEqual({ id: "ap-1", revision: 1 });
    expect(await ask.approve()).toEqual({ id: "ap-1", revision: 1 });
    expect(log.filter((l) => l[0] === "decision")).toEqual([["decision", "shop-a", "ap-1", true]]);
  });

  it("settles no on Keep, and a yes is then refused", async () => {
    const { c, log } = calls();
    const ask = removalAsk(c, "rt-1", "Brief");
    await ask.cancel();
    expect(log.filter((l) => l[0] === "decision")).toEqual([["decision", "shop-a", "ap-1", false]]);
    await expect(ask.approve()).rejects.toBeTruthy();
  });

  it("sends the answer to the shop the ask was opened for", async () => {
    let shop = "shop-a";
    const { c, log } = calls({ routineList: async () => ({ shop }) });
    const ask = removalAsk(c, "rt-1", "Brief");
    await ask.approve();
    shop = "shop-b";
    expect(log.map((l) => l[1])).toEqual(["shop-a", "shop-a"]);
  });
});

describe("a save that outlives its form", () => {
  it("closes the form it began in, and does not close one that replaced it", () => {
    const first = formLife();
    const second = formLife();
    let closed = 0;
    first.end();
    first.closeIfAlive(() => closed++);
    expect(closed).toBe(0);
    second.closeIfAlive(() => closed++);
    expect(closed).toBe(1);
  });
});
