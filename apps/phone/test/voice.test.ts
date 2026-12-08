// The iPhone's voice engine (src/voice.ts, item 346a) against a stand-in for the `manut-voice` Swift plugin that answers
// as VoicePlugin.swift does: its commands and their arguments, the words on the page's own channel, the refusals as codes,
// reading aloud and its end; and @manut/voice's rule that voice never answers an ask, run over this engine.
import type { MacBackend } from "@manut/machine-client";
import { ASK_RULE, ASSENT, createMic, createVoiceMode, type EngineHarness, type MicView } from "@manut/voice";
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
  type PendingStart = {
    id: number;
    token: string | null;
    channel: FakeChannel;
    route: "onDevice" | "apple";
    resolve: (v: { id: number; route: "onDevice" | "apple" }) => void;
    reject: (e: { message: string; code: string }) => void;
  };
  type PendingReply = {
    id: number;
    token: string | null;
    route: "onDevice" | "apple";
    resolve: (v: { id: number; route: "onDevice" | "apple" }) => void;
  };
  const state = {
    calls: [] as string[],
    listenTokens: [] as (string | null)[],
    stopCalls: [] as { id?: number; token?: string; keep: boolean }[],
    nextId: 1,
    pending: null as PendingStart | null,
    pendingReply: null as PendingReply | null,
    live: null as { id: number; token: string | null; channel: FakeChannel } | null,
    earlyCancelled: new Set<string>(),
    settledTokens: new Set<string>(),
    captureStarts: 0,
    holdListen: false,
    holdReply: false,
    mic: false,
    reading: null as { parts: string[]; onDone: FakeChannel } | null,
    onDevice: { "th-TH": false, "en-US": true } as Record<string, boolean>,
    refuse: null as string | null,
    voices: [{ id: "com.apple.voice.compact.th-TH.Kanya", name: "Kanya", lang: "th-TH" }],
  };
  const reject = (code: string) => Promise.reject({ message: code, code });
  function releaseListen() {
    const p = state.pending;
    if (!p) return;
    state.pending = null;
    state.live = { id: p.id, token: p.token, channel: p.channel };
    state.mic = true;
    state.captureStarts += 1;
    p.resolve({ id: p.id, route: p.route });
  }
  function releaseReply() {
    const r = state.pendingReply;
    if (!r) return;
    state.pendingReply = null;
    r.resolve({ id: r.id, route: r.route });
  }
  async function invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const name = command.replace("plugin:manut-voice|", "");
    if (name === command) throw new Error(`not the voice plugin: ${command}`);
    state.calls.push(`${name}${"keep" in args ? ` keep=${String(args.keep)}` : ""}`);
    switch (name) {
      case "status":
        return { lang: args.lang, supported: true, available: true, onDevice: state.onDevice[args.lang as string], speech: "allowed", mic: "allowed" };
      case "listen": {
        const token = typeof args.token === "string" && args.token.trim() ? args.token.trim() : null;
        state.listenTokens.push(token);
        if (token && state.earlyCancelled.has(token)) {
          state.earlyCancelled.delete(token);
          state.settledTokens.add(token);
          return reject("aborted");
        }
        if (state.refuse) return reject(state.refuse);
        if (state.pending || state.live) return reject("busy");
        const onDevice = state.onDevice[args.lang as string];
        if (!onDevice && !args.apple) return reject("apple-not-allowed");
        const id = state.nextId++;
        const route: "onDevice" | "apple" = onDevice ? "onDevice" : "apple";
        const channel = args.onSaid as FakeChannel;
        if (state.holdListen) {
          return new Promise((resolve, rej) => {
            state.pending = { id, token, channel, route, resolve, reject: rej };
          });
        }
        state.live = { id, token, channel };
        state.mic = true;
        state.captureStarts += 1;
        if (state.holdReply) {
          return new Promise((resolve) => {
            state.pendingReply = { id, token, route, resolve };
          });
        }
        return { id, route };
      }
      case "stop": {
        const id = typeof args.id === "number" ? args.id : undefined;
        const token = typeof args.token === "string" && args.token.trim() ? args.token.trim() : undefined;
        const keep = Boolean(args.keep);
        state.stopCalls.push({ ...(id !== undefined ? { id } : {}), ...(token !== undefined ? { token } : {}), keep });
        const matches = (entry: { id: number; token: string | null }) =>
          id !== undefined && token !== undefined
            ? entry.id === id && entry.token === token
            : id !== undefined
              ? entry.id === id
              : token !== undefined
                ? entry.token === token
                : false;
        if (state.pending && matches(state.pending)) {
          const p = state.pending;
          state.pending = null;
          if (p.token) state.settledTokens.add(p.token);
          p.reject({ message: "aborted", code: "aborted" });
          return;
        }
        const l = state.live;
        if (l && matches(l)) {
          state.mic = false;
          if (l.token) state.settledTokens.add(l.token);
          if (!keep) {
            state.live = null;
            l.channel.send({ kind: "ended", id: l.id, error: null });
          }
          return;
        }
        if (id === undefined && !keep && token && !state.settledTokens.has(token)) {
          state.earlyCancelled.add(token);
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
  return { FakeChannel, state, invoke, releaseListen, releaseReply };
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
  native.state.earlyCancelled.clear();
  native.state.settledTokens.clear();
  Object.assign(native.state, {
    calls: [],
    listenTokens: [],
    stopCalls: [],
    nextId: 1,
    pending: null,
    pendingReply: null,
    live: null,
    captureStarts: 0,
    holdListen: false,
    holdReply: false,
    mic: false,
    reading: null,
    refuse: null,
  });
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

describe("pending native listen cancellation (item 346c)", () => {
  it("rejects immediately when the signal is already aborted and calls neither listen nor stop", async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(phoneEars().listen("en-US", false, { heard: () => {}, ended: () => {} }, abort.signal)).rejects.toThrow("aborted");
    expect(native.state.calls).toEqual([]);
  });

  it("opening an ask in voice mode while native listen is pending calls stop immediately and prevents capture", async () => {
    native.state.holdListen = true;
    const sent: string[] = [];
    let announced = 0;
    const answers: { id: string; text: string }[] = [];
    const mode = createVoiceMode({
      ears: phoneEars(),
      mouth: phoneMouth(),
      lang: () => "en-US",
      apple: () => false,
      voice: () => undefined,
      send: (text) => void sent.push(text),
      answers: () => answers,
      announceAsk: () => void (announced += 1),
      onView: () => {},
    });

    mode.chat(false, false);
    mode.start();
    // Native listen is in flight and has not returned an id yet.
    expect(native.state.listenTokens).toHaveLength(1);
    const pendingToken = native.state.listenTokens[0]!;
    expect(pendingToken).toBeTruthy();
    expect(native.state.pending).not.toBeNull();
    expect(native.state.captureStarts).toBe(0);

    // An approval ask opens while listen is still pending: stop must reach the plugin in this same turn.
    mode.chat(true, true);
    expect(native.state.stopCalls).toEqual([{ token: pendingToken, keep: false }]);
    expect(native.state.pending).toBeNull();
    expect(native.state.mic).toBe(false);
    expect(mode.state.phase).toBe("paused");
    expect(announced).toBe(1);

    // Attempting to finish the cancelled start starts no capture and sends nothing.
    native.releaseListen();
    for (const word of ASSENT) say(word, true);
    await settle();
    expect(native.state.captureStarts).toBe(0);
    expect(native.state.mic).toBe(false);
    expect(sent).toEqual([]);

    // After the ask closes and the answer is read, a fresh listen starts cleanly with a new token.
    native.state.holdListen = false;
    mode.chat(true, false);
    answers.push({ id: "a1", text: "Done." });
    mode.chat(false, false);
    await settle();
    native.state.reading?.onDone.send({ kind: "done" });
    await settle();
    expect(native.state.mic).toBe(true);
    expect(native.state.captureStarts).toBe(1);
    expect(native.state.listenTokens).toHaveLength(2);
    expect(native.state.listenTokens[1]).not.toBe(pendingToken);
    mode.stop();
  });

  it("opening an ask while capture already started in Swift but Started has not crossed IPC stops capture immediately", async () => {
    native.state.holdReply = true;
    const sent: string[] = [];
    const ears = phoneEars();
    let seenHeard = 0;
    const wrappedEars: typeof ears = {
      ...ears,
      listen: (lang, apple, on, signal) =>
        ears.listen(
          lang,
          apple,
          {
            heard: (text, final) => {
              seenHeard += 1;
              on.heard(text, final);
            },
            ended: on.ended,
          },
          signal,
        ),
    };
    const mode = createVoiceMode({
      ears: wrappedEars,
      mouth: phoneMouth(),
      lang: () => "en-US",
      apple: () => false,
      voice: () => undefined,
      send: (text) => void sent.push(text),
      answers: () => [],
      announceAsk: () => {},
      onView: () => {},
    });

    mode.chat(false, false);
    mode.start();
    const token = native.state.listenTokens[0]!;
    const channel = native.state.live!.channel;
    // Native AVAudioEngine is already capturing, yet the JS page still has no Hearing or id.
    expect(native.state.mic).toBe(true);
    expect(native.state.pendingReply).not.toBeNull();
    // Deliver an early word across the channel microtask so it sits in `early` before the ask opens.
    channel.send({ kind: "heard", id: 1, text: "approve", final: false });
    await settle();

    // Opening an ask must stop native capture immediately in the same turn via the start token.
    mode.chat(true, true);
    expect(native.state.stopCalls).toEqual([{ token, keep: false }]);
    expect(native.state.mic).toBe(false);
    expect(mode.state.phase).toBe("paused");

    // The late IPC reply arrives afterwards: buffered and late words are discarded, nothing restarts, and nothing sends.
    native.releaseReply();
    channel.send({ kind: "heard", id: 1, text: "yes", final: true });
    await settle();
    expect(native.state.mic).toBe(false);
    expect(seenHeard).toBe(0);
    expect(sent).toEqual([]);
    // Belt-and-suspenders stop by id ran harmlessly when the late reply arrived.
    expect(native.state.stopCalls).toEqual([
      { token, keep: false },
      { id: 1, keep: false },
    ]);
  });

  it("stops native capture and rejects listen if a replayed early callback throws when Started arrives", async () => {
    native.state.holdReply = true;
    const ears = phoneEars();
    const boom = new Error("listener exploded");
    const listening = ears.listen("en-US", false, {
      heard: () => {
        throw boom;
      },
      ended: () => {},
    });
    const channel = native.state.live!.channel;
    channel.send({ kind: "heard", id: 1, text: "hello", final: false });
    await settle();

    native.releaseReply();
    await expect(listening).rejects.toThrow("listener exploded");
    expect(native.state.stopCalls).toEqual([{ id: 1, keep: false }]);
    expect(native.state.mic).toBe(false);
  });

  it("cancelling createMic while native listen is pending calls stop immediately and reports no refusal", async () => {
    native.state.holdListen = true;
    let text = "Keep";
    const onRefusal = vi.fn();
    const mic = createMic({
      ears: phoneEars(),
      text: () => text,
      setText: (t) => (text = t),
      onView: () => {},
      onRefusal,
    });

    const starting = mic.start("en-US", false);
    const token = native.state.listenTokens[0]!;
    expect(mic.view.kind).toBe("starting");

    mic.cancel();
    expect(native.state.stopCalls).toEqual([{ token, keep: false }]);
    expect(mic.view.kind).toBe("off");
    expect(native.state.mic).toBe(false);

    native.releaseListen();
    await starting;
    await settle();
    expect(native.state.captureStarts).toBe(0);
    expect(onRefusal).not.toHaveBeenCalled();
    expect(text).toBe("Keep");
  });

  it("rapid listen -> stop -> listen keeps generations isolated so the cancelled start cannot disturb the newer listen", async () => {
    const ears = phoneEars();
    const heard1 = vi.fn();
    const ended1 = vi.fn();
    native.state.holdListen = true;
    const abort1 = new AbortController();
    const first = ears.listen("en-US", false, { heard: heard1, ended: ended1 }, abort1.signal);
    const token1 = native.state.listenTokens[0]!;
    const channel1 = native.state.pending!.channel;

    // Abort first start while pending.
    abort1.abort();
    await expect(first).rejects.toThrow("aborted");
    expect(native.state.stopCalls).toEqual([{ token: token1, keep: false }]);

    // Immediately start a second listen.
    native.state.holdListen = false;
    const heard2: string[] = [];
    const ended2 = vi.fn();
    const second = await ears.listen("en-US", false, { heard: (t) => heard2.push(t), ended: ended2 });
    const token2 = native.state.listenTokens[1]!;
    expect(token2).not.toBe(token1);
    expect(native.state.mic).toBe(true);
    expect(native.state.live?.id).toBe(2);

    // Late messages on generation 1's channel or a stale stop cannot affect generation 2.
    channel1.send({ kind: "heard", id: 1, text: "approve", final: true });
    channel1.send({ kind: "ended", id: 1, error: null });
    say("hello from second");
    await settle();
    expect(heard1).not.toHaveBeenCalled();
    expect(ended1).not.toHaveBeenCalled();
    expect(native.state.mic).toBe(true);
    expect(heard2).toEqual(["hello from second"]);

    second.cancel();
    expect(native.state.mic).toBe(false);
  });
});
