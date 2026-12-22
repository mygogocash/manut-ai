import { describe, expect, it, vi } from "vitest";
import type { HeldTaken } from "./host";
import { createWindowHeld, pageName } from "./windowHeld";

// Item 221e: main's page takes what a lane's own window held for it, and sends each through its own send.

/** A core that hands each held message once, as `lane_held.rs` does, and records what this page settled. */
function fakeCore(held: HeldTaken[]) {
  const left = [...held];
  const settled: Array<[string, string, string, boolean]> = [];
  return {
    settled,
    host: {
      laneTake: vi.fn(async (session: string) => {
        const out = left.filter((m) => m.session === session);
        for (const m of out) left.splice(left.indexOf(m), 1);
        return out;
      }),
      laneSettle: vi.fn(async (session: string, commandId: string, page: string, sent: boolean) => {
        settled.push([session, commandId, page, sent]);
      }),
    },
  };
}

describe("a window's messages held for main", () => {
  it("are sent once each, in order, through main's own send, and settled by this page", async () => {
    const core = fakeCore([
      { session: "s1", command_id: "w-1", text: "first" },
      { session: "s1", command_id: "w-2", text: "second" },
      { session: "s2", command_id: "w-3", text: "another lane" },
    ]);
    const sent: string[] = [];
    const held = createWindowHeld({ host: core.host, page: "main-a", send: async (_id, text) => (sent.push(text), true), ready: () => true });
    // the event and the adoption both ask: the second take finds nothing more
    await Promise.all([held.take("s1"), held.take("s1")]);
    expect(sent).toEqual(["first", "second"]);
    expect(core.settled).toEqual([
      ["s1", "w-1", "main-a", true],
      ["s1", "w-2", "main-a", true],
    ]);
  });

  it("says a message main's send refused was not sent, and sends the rest", async () => {
    const core = fakeCore([
      { session: "s1", command_id: "w-1", text: "refused" },
      { session: "s1", command_id: "w-2", text: "taken" },
    ]);
    const held = createWindowHeld({ host: core.host, page: "main-a", send: async (_id, text) => text === "taken", ready: () => true });
    await held.take("s1");
    expect(core.settled.map(([, id, , sent]) => [id, sent])).toEqual([
      ["w-1", false],
      ["w-2", true],
    ]);
  });

  it("takes nothing while the session has no chat running here, so its messages stay held for later", async () => {
    const core = fakeCore([{ session: "s1", command_id: "w-1", text: "wait" }]);
    let running = false;
    const send = vi.fn(async () => true);
    const held = createWindowHeld({ host: core.host, page: "main-a", send, ready: () => running });
    await held.take("s1");
    expect(core.host.laneTake).not.toHaveBeenCalled();
    running = true;
    await held.take("s1");
    expect(send).toHaveBeenCalledOnce();
  });

  it("sends nothing when the take got no answer", async () => {
    const send = vi.fn(async () => true);
    const held = createWindowHeld({
      host: { laneTake: async () => Promise.reject(new Error("lost")), laneSettle: async () => undefined },
      page: "main-a",
      send,
      ready: () => true,
    });
    await held.take("s1");
    expect(send).not.toHaveBeenCalled();
  });

  // Item 377 (CodeRabbit on #1180): they are the words of whoever was signed in when the window sent them, so a deliberate sign-out ends
  // them. The shell forgets those it still holds (`core_lane_cleared`); those this page took before it are settled not sent, never sent.
  it("sends none of the rest once a deliberate sign-out comes while one is sent, and settles each not sent", async () => {
    const core = fakeCore([
      { session: "s1", command_id: "w-1", text: "first" },
      { session: "s1", command_id: "w-2", text: "second" },
      { session: "s1", command_id: "w-3", text: "third" },
    ]);
    let gen = 4;
    const sent: Array<[string, number]> = [];
    const held = createWindowHeld({
      host: core.host,
      page: "main-a",
      ready: () => true,
      gen: () => gen,
      // the person signs out while the first is being sent: main's send is given the number to ask again before its hand-over
      send: async (_id, text, g) => {
        sent.push([text, g]);
        gen += 1;
        return true;
      },
    });
    await held.take("s1");
    expect(sent).toEqual([["first", 4]]);
    expect(core.settled.map(([, id, , ok]) => [id, ok])).toEqual([
      ["w-1", true],
      ["w-2", false],
      ["w-3", false],
    ]);
  });

  it("sends nothing of a take whose answer comes after a deliberate sign-out", async () => {
    let gen = 0;
    const core = fakeCore([{ session: "s1", command_id: "w-1", text: "private words" }]);
    const take = core.host.laneTake;
    const host = {
      ...core.host,
      laneTake: async (session: string) => {
        const out = await take(session);
        gen += 1;
        return out;
      },
    };
    const send = vi.fn(async () => true);
    const held = createWindowHeld({ host, page: "main-a", ready: () => true, gen: () => gen, send });
    await held.take("s1");
    expect(send).not.toHaveBeenCalled();
    expect(core.settled).toEqual([["s1", "w-1", "main-a", false]]);
  });

  it("names each load of main's page apart, within the core's limit", () => {
    const a = pageName();
    expect(a).not.toBe(pageName());
    expect(a.startsWith("main-")).toBe(true);
    // PAGE_MAX in session_core/lane_held.rs
    expect(new TextEncoder().encode(a).length).toBeLessThanOrEqual(64);
  });
});
