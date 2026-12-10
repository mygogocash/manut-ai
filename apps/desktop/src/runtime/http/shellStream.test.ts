// The shell's streaming request command as the page calls it (shell.ts `shellStream`; src-tauri/src/api_stream.rs): the
// token goes as its own argument and never in the address, the events come on a channel of their own, Stop names the id the
// shell gave, and outside the desktop app nothing is started.
import { afterEach, describe, expect, it, vi } from "vitest";

const core = vi.hoisted(() => ({
  calls: [] as [string, Record<string, unknown>][],
  Channel: class {
    onmessage: (message: unknown) => void = () => {};
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: core.Channel,
  invoke: async (cmd: string, args: Record<string, unknown>) => {
    core.calls.push([cmd, args]);
    return cmd === "api_stream" ? 7 : undefined;
  },
}));

import { LinkDown, shellStream, type StreamEvent } from "./shell";

afterEach(() => {
  vi.unstubAllGlobals();
  core.calls.length = 0;
});

describe("shellStream", () => {
  it("starts the shell's stream with the token apart from the address, hears its events, and stops it by its id", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    const heard: StreamEvent[] = [];
    const streams = shellStream();
    const id = await streams.start("https://dev.manut.xyz/v1/buddy/hosted/stream", "tok-1", '{"requestId":"x"}', (e) => heard.push(e));
    expect(id).toBe(7);
    const [cmd, args] = core.calls[0];
    expect(cmd).toBe("api_stream");
    expect(args).toMatchObject({ url: "https://dev.manut.xyz/v1/buddy/hosted/stream", bearer: "tok-1", body: '{"requestId":"x"}' });
    expect(String(args.url)).not.toContain("tok-1");
    (args.onEvent as InstanceType<typeof core.Channel>).onmessage({ event: "text", text: "hi" });
    expect(heard).toEqual([{ event: "text", text: "hi" }]);
    await streams.stop(7);
    expect(core.calls[1]).toEqual(["api_stream_stop", { id: 7 }]);
  });

  it("starts nothing outside the desktop app", async () => {
    vi.stubGlobal("window", {});
    await expect(shellStream().start("https://dev.manut.xyz/v1/buddy/hosted/stream", "tok-1", "{}", () => {})).rejects.toEqual(new LinkDown("unsupported"));
    await shellStream().stop(1);
    expect(core.calls).toEqual([]);
  });
});
