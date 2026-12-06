// How the second window hears the shell's hints (item 266): on a channel it gives `windows_hear`, and no event; and what main, which the
// shell refuses the channel, does instead.
import { beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  calls: [] as string[],
  /** the channels pages gave `windows_hear`, so a test can write a hint down one as the shell does */
  channels: [] as { onmessage: (word: unknown) => void }[],
  refuse: false,
  listened: [] as string[],
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (word: unknown) => void = () => {};
  },
  invoke: async (command: string, args?: { onHint?: { onmessage: (word: unknown) => void } }) => {
    shell.calls.push(command);
    if (shell.refuse) throw "not_available";
    if (args?.onHint) shell.channels.push(args.onHint);
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string) => (shell.listened.push(name), () => {}),
}));

beforeEach(() => {
  vi.resetModules();
  shell.calls.length = 0;
  shell.channels.length = 0;
  shell.listened.length = 0;
  shell.refuse = false;
});

describe("the second window's hints", () => {
  it("come on one channel given once, a word each, and wake only those who asked for that word", async () => {
    const { hearHint } = await import("./hearHints");
    const changed = vi.fn();
    const menu = vi.fn();
    expect(await hearHint("changed", changed)).toBeTypeOf("function");
    await hearHint("menu", menu);
    expect(shell.calls).toEqual(["windows_hear"]);
    shell.channels[0].onmessage("changed");
    expect([changed.mock.calls.length, menu.mock.calls.length]).toEqual([1, 0]);
    shell.channels[0].onmessage("menu");
    expect([changed.mock.calls.length, menu.mock.calls.length]).toEqual([1, 1]);
    expect(shell.listened).toEqual([]);
  });

  it("wake nothing for a word that is no hint, and nothing after the page stopped hearing", async () => {
    const { hearHint } = await import("./hearHints");
    const wake = vi.fn();
    const stop = await hearHint("changed", wake);
    for (const word of ["menu-close", "windows-changed", "", null, 1, { kind: "changed" }]) shell.channels[0].onmessage(word);
    expect(wake).not.toHaveBeenCalled();
    stop!();
    shell.channels[0].onmessage("changed");
    expect(wake).not.toHaveBeenCalled();
  });

  it("go to main as events, since the shell gives main no channel", async () => {
    shell.refuse = true;
    const { hearHint } = await import("./hearHints");
    expect(await hearHint("changed", () => {})).toBeNull();
    const { shellBridge } = await import("./bridge");
    const { shellMenu } = await import("./menuRequest");
    await shellBridge.listen(() => {});
    await shellMenu.listen(() => {});
    expect(shell.listened).toEqual(["windows-changed", "menu-close"]);
    // the refusal is asked once for the page's life, not for each listener
    expect(shell.calls).toEqual(["windows_hear"]);
  });

  it("go to the second window's bridge and menu on the channel, never as an event", async () => {
    const { shellBridge } = await import("./bridge");
    const { shellMenu } = await import("./menuRequest");
    const changed = vi.fn();
    const menu = vi.fn();
    await shellBridge.listen(changed);
    await shellMenu.listen(menu);
    shell.channels[0].onmessage("changed");
    shell.channels[0].onmessage("menu");
    expect([changed.mock.calls.length, menu.mock.calls.length]).toEqual([1, 1]);
    expect(shell.listened).toEqual([]);
  });
});

describe("a hint that comes while the shell is still answering windows_hear", () => {
  it("is heard, and a refused channel leaves nothing registered", async () => {
    const { hearHint } = await import("./hearHints");
    const wake = vi.fn();
    const pending = hearHint("menu", wake);
    // the channel was given in the same turn as the call, before its answer came back
    shell.channels[0].onmessage("menu");
    expect(wake).toHaveBeenCalledTimes(1);
    await pending;

    vi.resetModules();
    shell.refuse = true;
    const again = await import("./hearHints");
    const late = vi.fn();
    expect(await again.hearHint("menu", late)).toBeNull();
    expect(shell.calls.length).toBeGreaterThan(0);
  });
});
