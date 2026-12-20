// How a snapshot reaches the page (item 163p, the lead's review of 163o): on a channel main's page makes and gives the shell
// (`snapshot_listen`), and not as an app event (`app-snapshot`). An app event reaches every window whose page listens for its name, and
// the second window may listen; a snapshot holds the words of whatever window was in front. The shell stands in here as a channel that
// can be sent on, and the event module as one that fails the test if the page listens for anything.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  channels: [] as { onmessage: (m: unknown) => void }[],
  invoked: [] as [string, Record<string, unknown> | undefined][],
  listened: [] as string[],
  /** what the shell answers a command with, or a rejection */
  answer: (_command: string): Promise<unknown> => Promise.resolve(null),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (m: unknown) => void = () => {};
    constructor() {
      tauri.channels.push(this);
    }
  },
  invoke: async (command: string, args?: Record<string, unknown>) => {
    tauri.invoked.push([command, args]);
    return tauri.answer(command);
  },
}));
// the page's store is not made here: it asks the shell about other things as it starts, and nothing below opens a chat
vi.mock("../state/store", async (original) => ({ ...(await original<typeof import("../state/store")>()), getStore: () => ({}) as never }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string) => {
    tauri.listened.push(name);
    return () => {};
  },
}));

beforeEach(() => {
  vi.resetModules();
  // the number of deliberate sign-outs is kept in the page's session storage (app/draftScope.ts), which this runtime has too: none yet
  globalThis.sessionStorage?.clear();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  tauri.channels.length = 0;
  tauri.invoked.length = 0;
  tauri.listened.length = 0;
  tauri.answer = () => Promise.resolve(null);
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
/** What the page asked of the shell about its snapshots. */
const asked = () => tauri.invoked.filter(([command]) => command === "snapshot_listen");
/** Each number of deliberate sign-outs the page told the shell it holds since it listened (item 377). */
const told = () => tauri.invoked.filter(([command]) => command === "snapshot_cleared").map(([, args]) => args);
/** The notice the page shows now, read the way the page reads it. */
async function noticeKind() {
  const { useSnapshotNotice } = await import("./snapshot");
  const Probe = () => createElement("i", null, useSnapshotNotice()?.kind ?? "none");
  return renderToStaticMarkup(createElement(Probe)).replace(/<\/?i>/g, "");
}

describe("the page's side of the snapshot's key", () => {
  it("listens on a channel it makes and hands the shell, and installs no listener for an app event", async () => {
    const { startSnapshots } = await import("./snapshot");
    startSnapshots();
    await settle();
    expect(tauri.channels).toHaveLength(1);
    expect(asked()).toHaveLength(1);
    // the shell's command takes the channel as `on_taken`, which Tauri names `onTaken` on this side, and the number of deliberate sign-outs
    // the page holds (item 377), none yet
    expect(Object.keys(asked()[0][1] ?? {})).toEqual(["onTaken", "cleared"]);
    expect(asked()[0][1]?.onTaken).toBe(tauri.channels[0]);
    expect(asked()[0][1]?.cleared).toBe(0);
    expect(tauri.listened).toEqual([]);
    // once per page load
    startSnapshots();
    await settle();
    expect(asked()).toHaveLength(1);
  });

  it("opens what the shell sends on the channel, and reads a message it cannot read as nothing", async () => {
    const { startSnapshots } = await import("./snapshot");
    startSnapshots();
    await settle();
    expect(await noticeKind()).toBe("none");
    tauri.channels[0].onmessage({ nothing: "a snapshot is not this" });
    tauri.channels[0].onmessage(null);
    await settle();
    expect(await noticeKind()).toBe("none");
    // the shell hands each press over with the number of deliberate sign-outs it was taken under (item 377), so one without it is refused
    tauri.channels[0].onmessage({ kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("none");
    // what the shell says when Accessibility is not on: the notice with the button that opens its pane
    tauri.channels[0].onmessage({ cleared: 0, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("needs");
  });

  // item 377: what a press read is the person's who pressed the key, and the shell may hand it over before it hears of a sign-out
  it("tells the shell of a deliberate sign-out, opens nothing a press took before it, and tells the shell again when one comes", async () => {
    const { startSnapshots } = await import("./snapshot");
    const { clearHalfDone } = await import("../app/signOutClear");
    startSnapshots();
    await settle();
    clearHalfDone({ dispatch: () => {} });
    await settle();
    expect(told()).toEqual([{ cleared: 1 }]);
    // handed over under the number before, as the shell had not heard yet: no notice, nothing opened, and the shell is told the page's again
    tauri.channels[0].onmessage({ cleared: 0, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("none");
    expect(told()).toEqual([{ cleared: 1 }, { cleared: 1 }]);
    // a press under the page's number opens as before, and tells the shell nothing
    tauri.channels[0].onmessage({ cleared: 1, kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("needs");
    expect(told()).toHaveLength(2);
    // a page that listens again says the number it holds, and the shell keeps a press for it only under that
    expect(asked().map(([, args]) => args?.cleared)).toEqual([0]);
  });

  it("tells the shell the number it holds when it listens after a deliberate sign-out", async () => {
    const { clearHalfDone } = await import("../app/signOutClear");
    clearHalfDone({ dispatch: () => {} });
    const { startSnapshots } = await import("./snapshot");
    startSnapshots();
    await settle();
    expect(asked().map(([, args]) => args?.cleared)).toEqual([1]);
  });

  it("tries again on the next call when the shell would not take the channel", async () => {
    tauri.answer = () => Promise.reject(new Error("not allowed"));
    const { startSnapshots } = await import("./snapshot");
    startSnapshots();
    await settle();
    tauri.answer = () => Promise.resolve(null);
    startSnapshots();
    await settle();
    expect(asked()).toHaveLength(2);
  });
});
