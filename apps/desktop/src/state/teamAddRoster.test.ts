// Item 237e: a member the owner adds to a shop whose roster holds only Buddy must show in the sidebar and on the Team page at
// once. The roster is the person's own list of rows, and `ensureRoster` leaves it alone while any listed bot is still there,
// so the new member has to be listed by the add itself.
import { describe, expect, it } from "vitest";
import { createStore } from "./store";
import { selectSidebarBots } from "./selectors";
import { MockHost, MockRuntime } from "../runtime/mock";

/** The demo runtime, but a shop that starts with Buddy alone and a team.add that brings Pim on, as the API's does. */
class OneBotRuntime extends MockRuntime {
  added = false;
  request: MockRuntime["request"] = async (op, params) => {
    if (op === "bots.list") {
      const all = await super.request("bots.list", {});
      return { ...all, bots: all.bots.filter((b) => b.is_default || (this.added && b.name === "pim")) } as never;
    }
    if (op === "team.add") {
      this.added = true;
      return { paused: false, since: null, members: ["pim"], routines: 0, running: [], holds: "routines", templates: ["nam", "ton"] } as never;
    }
    return super.request(op, params);
  };
}

describe("adding a member to a shop that lists only Buddy", () => {
  it("lists the new member in the sidebar, and leaves the roster alone when the add fails", async () => {
    const runtime = new OneBotRuntime(new MockHost());
    const store = createStore(runtime, { firstRoster: "default", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    expect(selectSidebarBots(store.getState()).map((b) => b.name)).toEqual(["buddy"]);
    await store.actions.teamAdd("pim");
    expect(selectSidebarBots(store.getState()).map((b) => b.name)).toEqual(["buddy", "pim"]);

    const failing = new OneBotRuntime(new MockHost());
    const refused = createStore(failing, { firstRoster: "default", hiddenBots: () => [], resume: () => null });
    await refused.actions.init();
    const send = failing.request;
    failing.request = ((op: string, params: never) => (op === "team.add" ? Promise.reject(new Error("refused")) : send(op as never, params))) as never;
    await expect(refused.actions.teamAdd("pim")).rejects.toThrow("refused");
    expect(selectSidebarBots(refused.getState()).map((b) => b.name)).toEqual(["buddy"]);
  });
});
