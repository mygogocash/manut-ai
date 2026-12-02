// Dictation's words reach the page that started it, and no other (item 163n, the lead's review): they come on a channel this page makes
// for each recognition and gives `voice_listen`, with the end on the same channel, and never as an app event (`voice-heard`), which the
// second window's page could hear by asking for its name. The shell stands in here as a channel that can be sent on, and the event
// module as one that records any listener the page installs.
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
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string) => {
    tauri.listened.push(name);
    return () => {};
  },
}));

const started = { id: 7, route: "onDevice" };

beforeEach(() => {
  vi.resetModules();
  tauri.channels.length = 0;
  tauri.invoked.length = 0;
  tauri.listened.length = 0;
  tauri.answer = (command) => Promise.resolve(command === "voice_listen" ? started : null);
});
afterEach(() => vi.useRealTimers());

async function ears() {
  const { getVoiceEngines } = await import("./engine");
  return getVoiceEngines().ears;
}

/** What the page was told, in order. */
function heard() {
  const got: string[] = [];
  const on = {
    heard: (text: string, final: boolean) => void got.push(`heard ${text}${final ? " (final)" : ""}`),
    ended: (error?: string) => void got.push(error ? `ended ${error}` : "ended"),
  };
  return { got, on };
}

const say = (m: unknown) => tauri.channels[0].onmessage(m);
const listens = () => tauri.invoked.filter(([command]) => command === "voice_listen");

describe("dictation's words, on the page's own channel", () => {
  it("makes a channel for the recognition and gives it to voice_listen, and listens for no app event", async () => {
    const r = heard();
    await (await ears()).listen("th-TH", false, r.on);
    expect(tauri.channels).toHaveLength(1);
    expect(listens()).toHaveLength(1);
    // the shell's command takes the channel as `on_said`, which Tauri names `onSaid` on this side
    expect(listens()[0][1]).toEqual({ lang: "th-TH", apple: false, onSaid: tauri.channels[0] });
    expect(tauri.listened).toEqual([]);
    // a second recognition has a channel of its own
    await (await ears()).listen("en-US", true, heard().on);
    expect(tauri.channels).toHaveLength(2);
    expect(listens()[1][1]?.onSaid).toBe(tauri.channels[1]);
  });

  it("keeps what is said before the shell answers, in order, and takes only its own recognition's words", async () => {
    let answer!: (v: unknown) => void;
    tauri.answer = (command) => (command === "voice_listen" ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(null));
    const r = heard();
    const listening = (await ears()).listen("th-TH", false, r.on);
    await vi.waitFor(() => expect(listens()).toHaveLength(1));
    say({ kind: "heard", id: 7, text: "สวั", final: false });
    say({ kind: "heard", id: 9, text: "someone else's", final: false });
    expect(r.got).toEqual([]);
    answer(started);
    await listening;
    expect(r.got).toEqual(["heard สวั"]);
    say({ kind: "heard", id: 7, text: "สวัสดี", final: true });
    say({ kind: "ended", id: 7, error: null });
    expect(r.got).toEqual(["heard สวั", "heard สวัสดี (final)", "ended"]);
    // nothing after the end
    say({ kind: "heard", id: 7, text: "late", final: false });
    say({ kind: "ended", id: 7, error: "failed:x:1" });
    expect(r.got).toEqual(["heard สวั", "heard สวัสดี (final)", "ended"]);
  });

  it("ends once when stopped, and hears nothing after a cancel", async () => {
    vi.useFakeTimers();
    const r = heard();
    const hearing = await (await ears()).listen("th-TH", false, r.on);
    hearing.stop();
    expect(tauri.invoked.at(-1)).toEqual(["voice_stop", { id: 7, keep: true }]);
    say({ kind: "heard", id: 7, text: "the last words", final: true });
    say({ kind: "ended", id: 7, error: null });
    // the page's own wait for the end is over: it does not end the recognition a second time
    await vi.advanceTimersByTimeAsync(10_000);
    expect(r.got).toEqual(["heard the last words (final)", "ended"]);

    const c = heard();
    const second = await (await ears()).listen("th-TH", false, c.on);
    second.cancel();
    expect(tauri.invoked.at(-1)).toEqual(["voice_stop", { id: 7, keep: false }]);
    tauri.channels[1].onmessage({ kind: "heard", id: 7, text: "dropped", final: false });
    tauri.channels[1].onmessage({ kind: "ended", id: 7, error: null });
    expect(c.got).toEqual([]);
  });

  it("says the shell's refusal, and hears nothing on the channel it made", async () => {
    tauri.answer = (command) => (command === "voice_listen" ? Promise.reject("mic-denied") : Promise.resolve(null));
    const r = heard();
    await expect((await ears()).listen("th-TH", false, r.on)).rejects.toBe("mic-denied");
    say({ kind: "heard", id: 7, text: "nobody listens", final: false });
    expect(r.got).toEqual([]);
  });
});
