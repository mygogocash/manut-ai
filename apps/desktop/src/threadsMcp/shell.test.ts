// How a program's call reaches the page (item 163p, the lead's review of 163o): on a channel main's page makes and gives the shell
// (`threads_mcp_listen`), and not as the app events `threads-mcp-call` and `threads-mcp-gone`. An app event reaches every window whose page
// listens for its name, and the second window may listen; a call carries a program's name, its path and what it asked for. The shell stands
// in here as a channel that can be sent on, and the event module as one that records what the page listens for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpCall } from "./shell";

const tauri = vi.hoisted(() => ({
  channels: [] as { onmessage: (m: unknown) => void }[],
  invoked: [] as [string, Record<string, unknown> | undefined][],
  listened: [] as string[],
  /** what the shell does while it takes the channel, as the real one can send a call at once */
  whileListening: (_channel: { onmessage: (m: unknown) => void }): void => {},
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
    if (command === "threads_mcp_listen") {
      tauri.whileListening(args?.onEvent as { onmessage: (m: unknown) => void });
      return true;
    }
    return null;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string) => {
    tauri.listened.push(name);
    return () => {};
  },
}));

const call = (id: string): McpCall => ({ id, tool: "send_to_chat", args: { chat: 2, message: "hello" }, program: { name: "Cursor", path: "/Applications/Cursor.app", callsItself: "cursor" } });

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  tauri.channels.length = 0;
  tauri.invoked.length = 0;
  tauri.listened.length = 0;
  tauri.whileListening = () => {};
});
afterEach(() => vi.unstubAllGlobals());

describe("the page's side of the door other programs reach the chats through", () => {
  it("listens on a channel it makes and hands the shell, and installs no listener for an app event", async () => {
    const { getMcpShell } = await import("./shell");
    await getMcpShell().listen(() => {}, () => {});
    expect(tauri.channels).toHaveLength(1);
    expect(tauri.invoked).toHaveLength(1);
    expect(tauri.invoked[0][0]).toBe("threads_mcp_listen");
    // the shell's command takes the channel as `on_event`, which Tauri names `onEvent` on this side
    expect(Object.keys(tauri.invoked[0][1] ?? {})).toEqual(["onEvent"]);
    expect(tauri.invoked[0][1]?.onEvent).toBe(tauri.channels[0]);
    expect(tauri.listened).toEqual([]);
  });

  it("hands a call, and a call that is gone, to the page as the shell sent them, and takes no other message for either", async () => {
    const { getMcpShell } = await import("./shell");
    const calls: McpCall[] = [];
    const gone: string[] = [];
    await getMcpShell().listen((c) => calls.push(c), (id) => gone.push(id));
    const channel = tauri.channels[0];
    channel.onmessage({ event: "call", data: call("tm-1") });
    channel.onmessage({ event: "gone", data: "tm-1" });
    expect(calls).toEqual([call("tm-1")]);
    expect(gone).toEqual(["tm-1"]);
    // anything else the channel carries is no call and no news of one
    for (const other of [null, undefined, "call", 7, {}, { event: "call" }, { event: "other", data: "tm-2" }, { event: "gone", data: 5 }, { event: "gone" }]) {
      expect(() => channel.onmessage(other)).not.toThrow();
    }
    expect(calls).toHaveLength(1);
    expect(gone).toEqual(["tm-1"]);
  });

  it("is ready to hear before the shell is told it may send, so a call sent at once is not lost", async () => {
    const { getMcpShell } = await import("./shell");
    const calls: McpCall[] = [];
    // the shell sends a call as soon as it holds the channel
    tauri.whileListening = (channel) => channel.onmessage({ event: "call", data: call("tm-early") });
    await getMcpShell().listen((c) => calls.push(c), () => {});
    expect(calls).toEqual([call("tm-early")]);
  });
});
