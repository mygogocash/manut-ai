// The iPhone's voice engine (src/voice.ts, item 346a) against a stand-in for the `manut-voice` Swift plugin that answers
// as VoicePlugin.swift does: its commands and their arguments, the words on the page's own channel, the refusals as codes,
// reading aloud and its end; and @manut/voice's rule that voice never answers an ask, run over this engine.
import type { MacBackend } from "@manut/machine-client";
import { ASK_RULE, createMic, type EngineHarness, type MicView } from "@manut/voice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Message = Record<string, unknown>;

const native = vi.hoisted(() => {
  class FakeChannel {
    onmessage: (m: never) => void = () => {};
    /** The plugin sends on it as Tauri does: after the current turn. */
    send(m: Message) {
      queueMicrotask(() => (this.onmessage as (m: Message) => void)(m));
    }
  }
  const state = {
    calls: [] as string[],
    nextId: 1,
    live: null as { id: number; channel: FakeChannel } | null,
    mic: false,
    reading: null as { parts: string[]; onDone: FakeChannel } | null,
    onDevice: { "th-TH": false, "en-US": true } as Record<string, boolean>,
    refuse: null as string | null,
    voices: [{ id: "com.apple.voice.compact.th-TH.Kanya", name: "Kanya", lang: "th-TH" }],
  };
  const reject = (code: string) => Promise.reject({ message: code, code });
  async function invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const name = command.replace("plugin:manut-voice|", "");
    if (name === command) throw new Error(`not the voice plugin: ${command}`);
    state.calls.push(`${name}${"keep" in args ? ` keep=${String(args.keep)}` : ""}`);
    switch (name) {
      case "status":
        return { lang: args.lang, supported: true, available: true, onDevice: state.onDevice[args.lang as string], speech: "allowed", mic: "allowed" };
      case "listen": {
        if (state.refuse) return reject(state.refuse);
        if (state.live) return reject("busy");
        const onDevice = state.onDevice[args.lang as string];
        if (!onDevice && !args.apple) return reject("apple-not-allowed");
        state.live = { id: state.nextId++, channel: args.onSaid as FakeChannel };
        state.mic = true;
        return { id: state.live.id, route: onDevice ? "onDevice" : "apple" };
      }
      case "stop": {
        const l = state.live;
        if (!l || l.id !== args.id) return;
        state.mic = false;
        if (!args.keep) {
          state.live = null;
          l.channel.send({ kind: "ended", id: l.id, error: null });
        }
        return;
      }
      case "voices":
        return { voices: state.voices };
      case "speak":
        state.reading = { parts: args.parts as string[], onDone: args.onDone as FakeChannel };
        return;
      case "hush":
        state.reading = null;
        return;
    }
    throw new Error(`unknown command ${name}`);
  }
  return { FakeChannel, state, invoke };
});

vi.mock("@tauri-apps/api/core", () => ({ Channel: native.FakeChannel, invoke: native.invoke }));

const { phoneEars, phoneMouth, phoneVoice } = await import("../src/voice");
const { phoneHost } = await import("../src/host");
const { phoneStrings } = await import("../src/strings");

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

/** The plugin hears words in the recognition that runs now. */
function say(text: string, final = false) {
  const l = native.state.live;
  if (l && native.state.mic) l.channel.send({ kind: "heard", id: l.id, text, final });
}

function harness(): EngineHarness {
  return {
    engines: { ears: phoneEars(), mouth: phoneMouth() },
    say,
    endListening() {
      const l = native.state.live;
      native.state.live = null;
      native.state.mic = false;
      l?.channel.send({ kind: "ended", id: l.id, error: null });
    },
    listening: () => native.state.mic,
    speaking: () => native.state.reading !== null,
    finishSpeaking() {
      const r = native.state.reading;
      native.state.reading = null;
      r?.onDone.send({ kind: "done" });
    },
    settle,
  };
}

beforeEach(() => {
  Object.assign(native.state, { calls: [], nextId: 1, live: null, mic: false, reading: null, refuse: null });
});
afterEach(() => vi.unstubAllGlobals());

describe("the iPhone's listening", () => {
  it("reads what the phone can do, and listens on the phone for English", async () => {
    const ears = phoneEars();
    expect(await ears.status("en-US")).toMatchObject({ onDevice: true, speech: "allowed" });
    const heard: string[] = [];
    const ended = vi.fn();
    const h = await ears.listen("en-US", false, { heard: (t) => heard.push(t), ended });
    expect(h.route).toBe("onDevice");
    say("show me");
    say("show me today's orders", true);
    await settle();
    expect(heard).toEqual(["show me", "show me today's orders"]);
    h.stop();
    native.state.live!.channel.send({ kind: "ended", id: 1, error: null });
    await settle();
    expect(ended).toHaveBeenCalledWith(undefined);
    expect(native.state.calls).toEqual(["status", "listen", "stop keep=true"]);
  });

  it("goes to Apple's servers only with the person's yes, and reads the plugin's refusals as codes", async () => {
    const ears = phoneEars();
    const on = { heard: () => {}, ended: () => {} };
    await expect(ears.listen("th-TH", false, on)).rejects.toThrow("apple-not-allowed");
    expect((await ears.listen("th-TH", true, on)).route).toBe("apple");
    await expect(ears.listen("th-TH", true, on)).rejects.toThrow("busy");
    native.state.live = null;
    native.state.refuse = "mic-denied";
    await expect(ears.listen("en-US", false, on)).rejects.toThrow("mic-denied");
  });

  it("hears nothing after a cancel, even what the plugin still sends, nor another recognition's words", async () => {
    const heard = vi.fn();
    const ended = vi.fn();
    const h = await phoneEars().listen("en-US", false, { heard, ended });
    const channel = native.state.live!.channel;
    channel.send({ kind: "heard", id: 99, text: "someone else's", final: false });
    await settle();
    h.cancel();
    expect(native.state.mic).toBe(false);
    channel.send({ kind: "heard", id: 1, text: "approve", final: true });
    channel.send({ kind: "ended", id: 1, error: null });
    await settle();
    expect(heard).not.toHaveBeenCalled();
    expect(ended).not.toHaveBeenCalled();
  });

  it("puts the words in the box through the shared microphone, after what was typed", async () => {
    let text = "Ask Pim";
    const views: MicView["kind"][] = [];
    const mic = createMic({ ears: phoneEars(), text: () => text, setText: (t) => (text = t), onView: (v) => views.push(v.kind), onRefusal: () => {} });
    void mic.start("en-US", false);
    await settle();
    say("about the order");
    await settle();
    expect(text).toBe("Ask Pim about the order");
    expect(views).toContain("listening");
  });
});

describe("the iPhone's reading aloud", () => {
  it("sends the answer in pieces with the voice asked, says done once, and nothing after a hush", async () => {
    const mouth = phoneMouth();
    await settle();
    expect(mouth.voices()).toEqual(native.state.voices);
    const done = vi.fn();
    mouth.speak("one\ntwo", "th-TH", "com.apple.voice.compact.th-TH.Kanya", done);
    expect(native.state.reading?.parts).toEqual(["one", "two"]);
    native.state.reading!.onDone.send({ kind: "done" });
    await settle();
    expect(done).toHaveBeenCalledTimes(1);

    const later = vi.fn();
    mouth.speak("three", "en-US", undefined, later);
    const onDone = native.state.reading!.onDone;
    mouth.cancel();
    expect(native.state.reading).toBeNull();
    onDone.send({ kind: "done" });
    await settle();
    expect(later).not.toHaveBeenCalled();
  });

  it("reads an answer of more than 64 pieces in batches, and says done only after the last", async () => {
    const mouth = phoneMouth();
    await settle();
    const done = vi.fn();
    mouth.speak(Array.from({ length: 65 }, (_, i) => `line ${i}`).join("\n"), "en-US", undefined, done);
    expect(native.state.reading?.parts).toHaveLength(64);
    native.state.reading!.onDone.send({ kind: "done" });
    await settle();
    expect(done).not.toHaveBeenCalled();
    expect(native.state.reading?.parts).toEqual(["line 64"]);
    native.state.reading!.onDone.send({ kind: "done" });
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("sends no further batch after a cancel", async () => {
    const mouth = phoneMouth();
    await settle();
    const done = vi.fn();
    mouth.speak(Array.from({ length: 65 }, (_, i) => `line ${i}`).join("\n"), "en-US", undefined, done);
    const first = native.state.reading!.onDone;
    mouth.cancel();
    first.send({ kind: "done" });
    await settle();
    expect(native.state.reading).toBeNull();
    expect(done).not.toHaveBeenCalled();
  });
});

describe("the iPhone's voice in the app and out of it", () => {
  it("is there in the app, made once, and absent in a browser preview, where no microphone shows", () => {
    expect(phoneVoice()).toBeNull();
    expect(phoneHost(phoneStrings(), {} as MacBackend, null).voice).toBeNull();
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const voice = phoneVoice();
    expect(voice).not.toBeNull();
    expect(phoneVoice()).toBe(voice);
    expect(phoneHost(phoneStrings(), {} as MacBackend, null).voice).toBe(voice);
  });
});

describe("voice never answers an ask, on the iPhone", () => {
  for (const c of ASK_RULE) it(c.name, () => c.run(harness()));
});
