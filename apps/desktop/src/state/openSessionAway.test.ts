// Opening a session whose terminal is in the second window (item 266, CodeRabbit on #552): a late refusal to bring that window forward gives the
// terminal back and shows it in main, but never replaces what the person opened while the window was being asked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { setForwarder } from "../windows/holder";
import { resetTermPlacement, setTermPlacement } from "../windows/termPlacement";
import { createStore, type BridgeLike } from "./store";

afterEach(() => {
  setForwarder(null);
  resetTermPlacement();
});

function away(settle: { resolve: (yes: boolean) => void }) {
  setForwarder({ forward: () => new Promise<boolean>((r) => (settle.resolve = r)), main: async () => undefined, held: async () => false, giveBack: async () => undefined });
  setTermPlacement({ sessionId: "7" });
}

describe("openSession for a terminal in the second window", () => {
  it("shows the session in main when the window cannot come forward and nothing else was opened", async () => {
    const store = createStore({ request: vi.fn(async () => ({})) } as unknown as BridgeLike);
    const settle = { resolve: (_: boolean) => undefined };
    away(settle);
    store.actions.openSession("7");
    settle.resolve(false);
    await vi.waitFor(() => expect(store.getState().ui.session).toBe("7"));
  });

  it("leaves a session the person opened meanwhile alone", async () => {
    const store = createStore({ request: vi.fn(async () => ({})) } as unknown as BridgeLike);
    const settle = { resolve: (_: boolean) => undefined };
    away(settle);
    store.actions.openSession("7");
    store.actions.openSession("other");
    settle.resolve(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(store.getState().ui.session).toBe("other");
  });
});
