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
    // the shell's command takes the channel as `on_taken`, which Tauri names `onTaken` on this side
    expect(Object.keys(asked()[0][1] ?? {})).toEqual(["onTaken"]);
    expect(asked()[0][1]?.onTaken).toBe(tauri.channels[0]);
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
    // what the shell says when Accessibility is not on: the notice with the button that opens its pane
    tauri.channels[0].onmessage({ kind: "needs", what: "accessibility" });
    await settle();
    expect(await noticeKind()).toBe("needs");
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
