// The ask rule's cases (askRule.ts) against a plain engine that keeps the rule, and against engines that break it in each
// way a platform could: a microphone that keeps listening after a cancel, or a voice that
// keeps reading after a cancel. Each case must pass the first and catch the others, or it would let a real engine through.
import { describe, expect, it } from "vitest";
import { ASK_RULE, ASSENT, type EngineHarness } from "../src/askRule";
import type { HearCallbacks } from "../src/engine";

type Flaw = "none" | "deaf-cancel" | "loud-cancel" | "mute";

/** An engine over a pretend platform, with one flaw or none. */
function harness(flaw: Flaw): EngineHarness {
  let live: HearCallbacks | null = null;
  let mic = false;
  let voice: (() => void) | null = null;
  let words = "";
  return {
    engines: {
      ears: {
        status: async (lang) => ({ lang, supported: true, available: true, onDevice: false, speech: "allowed", mic: "allowed" }),
        listen: async (_lang, apple, on) => {
          live = on;
          mic = true;
          return {
            route: apple ? "apple" : "onDevice",
            stop: () => {
              // the platform finishes: its last words come when it ends by itself (endListening)
            },
            cancel: () => {
              if (flaw !== "deaf-cancel") mic = false;
              live = null;
            },
          };
        },
      },
      mouth: flaw === "mute" ? null : {
        voices: () => [],
        speak: (_text, _lang, _voice, done) => void (voice = done),
        cancel: () => {
          if (flaw !== "loud-cancel") voice = null;
        },
      },
    },
    say(text, final = false) {
      words = text;
      if (mic) live?.heard(text, final);
    },
    endListening() {
      const l = live;
      live = null;
      mic = false;
      if (words) l?.heard(words, true);
      words = "";
      l?.ended();
    },
    listening: () => mic,
    speaking: () => voice !== null,
    finishSpeaking() {
      const d = voice;
      voice = null;
      d?.();
    },
    settle: () => new Promise((r) => setTimeout(r, 0)),
  };
}

describe("voice never answers an ask", () => {
  for (const c of ASK_RULE) it(`holds for an engine that keeps it: ${c.name}`, () => c.run(harness("none")));

  it("holds the cases for an engine with no mouth, which has no voice to stop", async () => {
    for (const c of ASK_RULE) await c.run(harness("mute"));
  });

  it("catches a microphone that keeps listening after voice mode drops it", async () => {
    await expect(ASK_RULE[0]!.run(harness("deaf-cancel"))).rejects.toThrow(/microphone still listened/);
    await expect(ASK_RULE[2]!.run(harness("deaf-cancel"))).rejects.toThrow(/microphone still listened/);
  });

  it("catches a voice that keeps reading after voice mode hushes it", async () => {
    await expect(ASK_RULE[1]!.run(harness("loud-cancel"))).rejects.toThrow(/still read aloud/);
  });

  it("names the words a person would try, in English and Thai", () => {
    expect(ASSENT).toEqual(expect.arrayContaining(["yes", "allow", "approve", "ใช่", "อนุญาต"]));
  });
});
