// The second window's capability grants `core:event:allow-listen` and not `allow-unlisten` (item 163p, the lead's review of 163o): Tauri's
// `unlisten_js` removes an id from every window's listeners and the ids come from one app-wide counter, so a script bug in that window could
// remove main's. Without the grant the call to stop listening is refused, which is a promise that rejects and that no caller reads. These
// tests stand the event module in for Tauri's, whose unlisten the shell refuses, and hold that the page ignores the refusal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const event = vi.hoisted(() => ({
  heard: [] as [string, (e: unknown) => void][],
  /** what the shell does when the page asks to stop listening: refuses it, as the second window's grant does, or lets it through */
  unlisten: (): Promise<void> => Promise.reject(new Error("event.unlisten not allowed on window secondary")),
  asked: 0,
}));
// the shell refuses `windows_hear` to a page that is not the second window, which is main's answer, so main hears events as before (item 266)
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (word: unknown) => void = () => {};
  },
  invoke: async () => {
    throw "not_available";
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (e: unknown) => void) => {
    event.heard.push([name, handler]);
    // as Tauri's: the function that stops listening returns a promise, though its type says it returns nothing
    return () => {
      event.asked += 1;
      return event.unlisten();
    };
  },
}));

let unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => void unhandled.push(reason);
beforeEach(() => {
  event.heard.length = 0;
  event.asked = 0;
  event.unlisten = () => Promise.reject(new Error("event.unlisten not allowed on window secondary"));
  unhandled = [];
  process.on("unhandledRejection", onUnhandled);
});
afterEach(() => void process.off("unhandledRejection", onUnhandled));
/** Lets a rejection that nobody handles surface: Node reports it a turn after the promise is rejected. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("hearing an event of the shell in the second window", () => {
  it("wakes the page for each event, and hands it nothing of the event's own", async () => {
    const { listenQuietly } = await import("./quietListen");
    const wake = vi.fn();
    await listenQuietly("windows-changed", wake);
    expect(event.heard.map(([name]) => name)).toEqual(["windows-changed"]);
    event.heard[0][1]({ payload: "anything an event can carry" });
    expect(wake).toHaveBeenCalledOnce();
    expect(wake).toHaveBeenCalledWith();
  });

  it("stops listening without an error when the shell refuses to stop it", async () => {
    const { listenQuietly } = await import("./quietListen");
    const stop = await listenQuietly("windows-changed", () => {});
    expect(() => stop()).not.toThrow();
    await settle();
    expect(event.asked).toBe(1);
    // the refusal is the shell's answer and nobody's to read: no rejection was left over
    expect(unhandled).toEqual([]);
  });

  it("ignores an unlisten that fails at once as well, since nothing is left to undo", async () => {
    const { listenQuietly } = await import("./quietListen");
    const stop = await listenQuietly("windows-changed", () => {});
    event.unlisten = () => {
      throw new Error("the window is gone");
    };
    expect(() => stop()).not.toThrow();
    expect(event.asked).toBe(1);
  });

  it("stops listening as it always did where the shell lets it", async () => {
    event.unlisten = () => Promise.resolve();
    const { listenQuietly } = await import("./quietListen");
    const stop = await listenQuietly("menu-close", () => {});
    stop();
    await settle();
    expect(event.asked).toBe(1);
    expect(unhandled).toEqual([]);
  });

  it("is the way main's bridge and menu request listen, so neither leaves a refusal behind", async () => {
    const { shellBridge } = await import("./bridge");
    const { shellMenu, MENU_HINT } = await import("./menuRequest");
    const stops = [await shellBridge.listen(() => {}), await shellMenu.listen(() => {})];
    expect(event.heard.map(([name]) => name)).toEqual(["windows-changed", MENU_HINT]);
    for (const stop of stops) stop();
    await settle();
    expect(event.asked).toBe(2);
    expect(unhandled).toEqual([]);
  });
});
