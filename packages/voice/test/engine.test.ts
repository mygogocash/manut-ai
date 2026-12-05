// The page's own reading aloud (engine.ts `speechSynthesisMouth`, the desktop's webMouth lifted by item 346a), over a
// stand-in speechSynthesis: an answer as short utterances one after another, in the language and voice asked, `done`
// once at the end, and nothing after a cancel.
import { afterEach, describe, expect, it, vi } from "vitest";
import { speechSynthesisMouth } from "../src/engine";

class Utterance {
  lang = "";
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

function stand() {
  const queue: Utterance[] = [];
  const ss = {
    cancel: vi.fn(() => void queue.splice(0)),
    speak: vi.fn((u: Utterance) => void queue.push(u)),
    getVoices: () => [{ voiceURI: "kanya", name: "Kanya", lang: "th-TH" }],
  };
  vi.stubGlobal("window", { speechSynthesis: ss });
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  return { ss, queue, finish: () => queue.shift()?.onend?.() };
}

afterEach(() => vi.unstubAllGlobals());

describe("reading aloud with the page's speechSynthesis", () => {
  it("is absent where the page has none", () => {
    vi.stubGlobal("window", {});
    expect(speechSynthesisMouth()).toBeNull();
  });

  it("reads an answer in pieces, with the voice asked, and says done once", () => {
    const s = stand();
    const mouth = speechSynthesisMouth()!;
    expect(mouth.voices()).toEqual([{ id: "kanya", name: "Kanya", lang: "th-TH" }]);
    const done = vi.fn();
    mouth.speak("one\ntwo", "th-TH", "kanya", done);
    expect(s.queue[0]).toMatchObject({ text: "one", lang: "th-TH", voice: { name: "Kanya" } });
    s.finish();
    expect(s.queue[0]?.text).toBe("two");
    s.finish();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("stops at once on cancel, and done never comes", () => {
    const s = stand();
    const mouth = speechSynthesisMouth()!;
    const done = vi.fn();
    mouth.speak("one\ntwo", "en-US", undefined, done);
    const first = s.queue[0]!;
    mouth.cancel();
    expect(s.ss.cancel).toHaveBeenCalled();
    first.onend?.();
    first.onerror?.();
    expect(done).not.toHaveBeenCalled();
  });
});
