// The web app's voice engine (src/voice/webSpeech.ts, item 346a) over a stand-in for the browser's SpeechRecognition and
// speechSynthesis: absent where the browser cannot listen, the person's yes before any audio goes to the browser's
// service, the words heard, the browser's errors as our refusals, and @manut/voice's rule that voice never answers an ask,
// run over this engine.
import { ASK_RULE, type EngineHarness } from "@manut/voice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webRefusal, webSpeechEars, webSpeechVoice } from "../src/voice";

/** The browser's recognition as Chrome and Safari behave: `start` begins capture a moment later, `stop` ends after the
 *  last result, `abort` ends at once, and every event comes after the current turn. */
class FakeRecognition {
  static live: FakeRecognition | null = null;
  static made = 0;
  static failStart: string | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  onstart: (() => void) | null = null;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  capturing = false;
  private said: string[] = [];
  constructor() {
    FakeRecognition.made += 1;
  }
  start() {
    if (FakeRecognition.live) throw new Error("InvalidStateError");
    FakeRecognition.live = this;
    const fail = FakeRecognition.failStart;
    setTimeout(() => {
      if (fail) {
        this.onerror?.({ error: fail });
        this.end();
        return;
      }
      this.capturing = true;
      this.onstart?.();
    });
  }
  /** The browser hears words: one result per phrase, the last one revised as it goes. */
  hear(text: string, final: boolean) {
    if (!this.capturing) return;
    this.said = [text];
    const results = this.said.map((t) => Object.assign([{ transcript: t }], { isFinal: final }));
    setTimeout(() => this.onresult?.({ results }));
  }
  stop() {
    this.capturing = false;
  }
  abort() {
    this.capturing = false;
    setTimeout(() => {
      this.onerror?.({ error: "aborted" });
      this.end();
    });
  }
  end() {
    this.capturing = false;
    if (FakeRecognition.live === this) FakeRecognition.live = null;
    this.onend?.();
  }
}

/** The browser's speechSynthesis: what it reads now, until it ends or is cancelled. */
function fakeSynthesis() {
  const queue: { text: string; onend: (() => void) | null }[] = [];
  return {
    queue,
    synthesis: {
      getVoices: () => [],
      speak: (u: { text: string; onend: (() => void) | null }) => void queue.push(u),
      cancel: () => void queue.splice(0),
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

let synth: ReturnType<typeof fakeSynthesis>;
beforeEach(() => {
  FakeRecognition.live = null;
  FakeRecognition.made = 0;
  FakeRecognition.failStart = null;
  synth = fakeSynthesis();
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
  vi.stubGlobal("speechSynthesis", synth.synthesis);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      lang = "";
      voice = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function harness(): EngineHarness {
  const engines = webSpeechVoice();
  if (!engines) throw new Error("no engine");
  return {
    engines,
    say: (text, final = false) => FakeRecognition.live?.hear(text, final),
    endListening: () => setTimeout(() => FakeRecognition.live?.end()),
    listening: () => FakeRecognition.live?.capturing ?? false,
    speaking: () => synth.queue.length > 0,
    finishSpeaking: () => synth.queue.shift()?.onend?.(),
    settle,
  };
}

describe("the web app's voice, where the browser has it", () => {
  it("is absent where the browser cannot listen, so no microphone shows", () => {
    vi.stubGlobal("webkitSpeechRecognition", undefined);
    expect(webSpeechVoice()).toBeNull();
  });

  it("reads every language as off the device, and listens only after the person's yes", async () => {
    const ears = webSpeechVoice()!.ears;
    expect(await ears.status("en-US")).toMatchObject({ supported: true, onDevice: false });
    await expect(ears.listen("th-TH", false, { heard: () => {}, ended: () => {} })).rejects.toThrow("apple-not-allowed");
    expect(FakeRecognition.made).toBe(0);
    const h = await ears.listen("th-TH", true, { heard: () => {}, ended: () => {} });
    expect(h.route).toBe("browser");
    expect(FakeRecognition.live).toMatchObject({ lang: "th-TH", continuous: true, interimResults: true });
    await expect(ears.listen("th-TH", true, { heard: () => {}, ended: () => {} })).rejects.toThrow("busy");
  });

  it("a start dropped before the browser reports it began aborts the recognizer and frees the engine (CodeRabbit, #531)", async () => {
    const ears = webSpeechVoice()!.ears;
    const abort = new AbortController();
    const abortSpy = vi.spyOn(FakeRecognition.prototype, "abort");
    const starting = ears.listen("th-TH", true, { heard: () => {}, ended: () => {} }, abort.signal);
    // `start` has been called and `onstart` has not yet come: the page has no Hearing to cancel, only the signal.
    abort.abort();
    await expect(starting).rejects.toThrow("aborted");
    expect(abortSpy).toHaveBeenCalledTimes(1);
    await settle();
    // the engine is free again, and a signal already aborted starts nothing
    const h = await ears.listen("th-TH", true, { heard: () => {}, ended: () => {} });
    expect(h.route).toBe("browser");
    h.cancel();
    const made = FakeRecognition.made;
    await expect(ears.listen("th-TH", true, { heard: () => {}, ended: () => {} }, abort.signal)).rejects.toThrow("aborted");
    expect(FakeRecognition.made).toBe(made);
  });

  it("hands over the words heard, and the end after a stop", async () => {
    const heard: string[] = [];
    const ended = vi.fn();
    const h = await webSpeechEars(FakeRecognition).listen("th-TH", true, { heard: (t) => heard.push(t), ended });
    FakeRecognition.live!.hear("สวัสดี", false);
    await settle();
    h.stop();
    FakeRecognition.live!.end();
    expect(heard).toEqual(["สวัสดี"]);
    expect(ended).toHaveBeenCalledWith(undefined);
  });

  it("refuses with the browser's reason when it cannot start", async () => {
    FakeRecognition.failStart = "not-allowed";
    await expect(webSpeechEars(FakeRecognition).listen("en-US", true, { heard: () => {}, ended: () => {} })).rejects.toThrow("mic-denied");
    expect(webRefusal("audio-capture")).toBe("input");
    expect(webRefusal("network")).toBe("unavailable");
    expect(webRefusal("service-not-allowed")).toBe("speech-denied");
    expect(webRefusal("language-not-supported")).toBe("unsupported");
    expect(webRefusal("no-speech")).toBeNull();
    expect(webRefusal("something new")).toBe("failed");
  });

  it("hears nothing after a cancel", async () => {
    const heard = vi.fn();
    const ended = vi.fn();
    const h = await webSpeechEars(FakeRecognition).listen("en-US", true, { heard, ended });
    const r = FakeRecognition.live!;
    h.cancel();
    r.capturing = true;
    r.hear("approve", true);
    await settle();
    expect(heard).not.toHaveBeenCalled();
    expect(ended).not.toHaveBeenCalled();
  });
});

describe("voice never answers an ask, on the web", () => {
  for (const c of ASK_RULE) it(c.name, () => c.run(harness()));
});
