// Voice in the screens (item 346b): the composer's microphone, Home's pill, voice mode and Call, over a stand-in engine. What
// these hold most closely is the rule that never bends (docs/voice.md): voice never answers an ask. When an ask opens, each of
// them stops listening and reading in the same render, the one sentence is said, and nothing heard meanwhile is sent.
import type { ApprovalAsk, MacRemote, MacView, MessageView, OpenChat } from "@manut/machine-client";
import { ASSENT, PAUSE_MS, PREF_KEYS, voiceWords as consentWords, type VoiceEngines } from "@manut/voice";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPage } from "../src/frame/ChatPage";
import { Composer, MESSAGE_MAX } from "../src/chat/Composer";
import { MobileHostProvider, type MobileHost } from "../src/host";
import { HomeComposer } from "../src/screens/home";
import { useVoiceMode, type VoiceChat } from "../src/voiceui";
import { standIn } from "./voiceStandIn";
import { voiceWords as screenWords } from "../src/voiceui/words";
import { phoneStrings, phoneWords } from "./words";

const s = phoneStrings();
const f = phoneWords.frame;
const NOW = Date.parse("2026-12-05T03:00:00Z");
const SEC = NOW / 1000;

const hostOf = (voice: VoiceEngines | null): MobileHost => ({ YourMac: () => null, voice, voicePlatform: "web" });
const settle = () => act(async () => {
  await Promise.resolve();
});

beforeEach(() => {
  // English recognizes on the device in the stand-in, so no question is asked unless a test makes one.
  localStorage.setItem(PREF_KEYS.lang, "en-US");
});
afterEach(() => vi.restoreAllMocks());

describe("the composer's microphone", () => {
  function box(engine: ReturnType<typeof standIn> | null, props: { asking?: boolean; mic?: boolean } = {}) {
    const send = vi.fn();
    const ui = (asking: boolean) => (
      <MobileHostProvider host={hostOf(engine?.engines ?? null)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={send} {...(props.mic === false ? {} : { mic: { asking } })} />
      </MobileHostProvider>
    );
    const view = render(ui(props.asking ?? false));
    return { send, ask: (asking: boolean) => view.rerender(ui(asking)), field: () => screen.getByRole("textbox") as HTMLTextAreaElement };
  }
  const press = async () => {
    fireEvent.click(screen.getByTestId("chat-mic"));
    await settle();
    await settle();
  };

  it("is shown only where the host has an engine and the box was given a microphone", () => {
    box(null);
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    box(standIn(), { mic: false });
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    box(standIn());
    expect(screen.getAllByTestId("chat-mic")).toHaveLength(1);
  });

  it("puts the words after what was typed as they are heard, and sends nothing by itself", async () => {
    const engine = standIn();
    const { send, field } = box(engine);
    fireEvent.change(field(), { target: { value: "Ask Pim" } });
    await press();
    expect(engine.log.listens).toEqual([{ lang: "en-US", apple: false }]);
    expect(screen.getByTestId("chat-mic").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("voice-mic-line").textContent).toContain("Listening in English, on this device.");
    act(() => engine.hear("about the"));
    expect(field().value).toBe("Ask Pim about the");
    act(() => engine.hear("about the late order"));
    expect(field().value).toBe("Ask Pim about the late order");
    expect(send).not.toHaveBeenCalled();
  });

  it("stops on Escape or the button and keeps the words; typing ends it at once", async () => {
    const engine = standIn();
    const { send, field } = box(engine);
    await press();
    act(() => engine.hear("hello"));
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(engine.log.stopped).toBe(1);
    act(() => engine.end());
    expect(field().value).toBe("hello");
    expect(screen.getByTestId("chat-mic").getAttribute("aria-pressed")).toBe("false");
    // again, then a key typed: the listening is dropped at once and the words stay
    await press();
    act(() => engine.hear("world"));
    expect(field().value).toBe("hello world");
    fireEvent.change(field(), { target: { value: "hello world!" } });
    expect(engine.log.cancelled).toBe(1);
    expect(engine.listening()).toBe(false);
    act(() => engine.hear("ignored"));
    expect(field().value).toBe("hello world!");
    expect(send).not.toHaveBeenCalled();
  });

  it("Escape stops it when focus is on the microphone, which was started from the keyboard (CodeRabbit, #531)", async () => {
    const engine = standIn();
    box(engine);
    await press();
    expect(engine.listening()).toBe(true);
    fireEvent.keyDown(screen.getByTestId("chat-mic"), { key: "Escape" });
    expect(engine.log.stopped).toBe(1);
  });

  it("never holds more than the box takes: dictated words past the limit are cut and listening stops there (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const send = vi.fn();
    render(
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={send} max={12} mic={{ asking: false }} />
      </MobileHostProvider>,
    );
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Remind me" } });
    await press();
    act(() => engine.hear("to call the florist"));
    expect(field.value).toBe("Remind me to");
    expect(field.value.length).toBeLessThanOrEqual(12);
    expect(engine.log.stopped).toBe(1);
  });

  it("lets go of the microphone, keeping the words, when Call is asked for on its chat (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const ui = (off: boolean) => (
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={vi.fn()} mic={{ asking: false, off }} />
      </MobileHostProvider>
    );
    const view = render(ui(false));
    await press();
    act(() => engine.hear("hello"));
    view.rerender(ui(true));
    expect(engine.log.cancelled).toBe(1);
    expect(engine.listening()).toBe(false);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("hello");
  });

  it("withholds the microphone while the chat cannot say whether an ask waits, and drops a listening when that is lost (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const ui = (unsure: boolean) => (
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={vi.fn()} mic={{ asking: false, unsure }} />
      </MobileHostProvider>
    );
    const view = render(ui(true));
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    view.rerender(ui(false));
    await press();
    act(() => engine.hear("hello"));
    expect(engine.listening()).toBe(true);
    view.rerender(ui(true));
    expect(engine.listening()).toBe(false);
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    // the box keeps what was typed and heard, and the microphone is back after a complete read
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("hello");
    view.rerender(ui(false));
    expect(screen.getByTestId("chat-mic")).not.toBeNull();
  });

  it("withdraws the open question when the microphone is retired, so it does not return later (CodeRabbit, #531)", async () => {
    localStorage.setItem(PREF_KEYS.lang, "th-TH");
    const engine = standIn({ onDevice: false });
    const ui = (unsure: boolean) => (
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={vi.fn()} mic={{ asking: false, unsure }} />
      </MobileHostProvider>
    );
    const view = render(ui(false));
    await press();
    expect(screen.getByTestId("voice-consent")).not.toBeNull();
    view.rerender(ui(true));
    view.rerender(ui(false));
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    await press();
    expect(screen.getByTestId("voice-consent")).not.toBeNull();
  });

  it("drops a start that has not begun when the box is typed in, so the platform recognizer is aborted at once (CodeRabbit, #531)", async () => {
    const engine = standIn({}, { slowStart: true });
    box(engine);
    await press();
    expect(engine.log.listens).toHaveLength(1);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "typed" } });
    expect(engine.log.aborted).toBe(1);
    engine.begin();
    await settle();
    expect(engine.listening()).toBe(false);
  });

  it("says so when the status read fails, instead of failing silently (CodeRabbit, #531)", async () => {
    const engine = standIn();
    engine.engines.ears.status = async () => {
      throw new Error("plugin_down");
    };
    box(engine);
    await press();
    expect(screen.getByTestId("voice-mic-line").textContent).toContain(screenWords.refusals.failed);
  });

  it("sends what is in the box, heard words included, only when Send is pressed, and ends the listening", async () => {
    const engine = standIn();
    const { send, field } = box(engine);
    await press();
    act(() => engine.hear("order two"));
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(send).toHaveBeenCalledExactlyOnceWith("order two");
    expect(engine.listening()).toBe(false);
    expect(field().value).toBe("");
  });

  it("asks once before audio leaves the device, in the person's language, and 'Not now' listens to nothing", async () => {
    localStorage.setItem(PREF_KEYS.lang, "th-TH");
    const engine = standIn({ onDevice: false });
    box(engine);
    await press();
    const card = screen.getByTestId("voice-consent");
    expect(card.textContent).toContain(consentWords("th-TH").consent("web", "th-TH").title);
    expect(engine.log.listens).toEqual([]);
    fireEvent.click(screen.getByTestId("voice-consent-no"));
    await settle();
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    expect(engine.log.listens).toEqual([]);
    // asked again at the next press; the yes is kept, so it is not asked a third time
    await press();
    expect(screen.getByTestId("voice-consent")).not.toBeNull();
    fireEvent.click(screen.getByTestId("voice-consent-yes"));
    await settle();
    await settle();
    expect(engine.log.listens).toEqual([{ lang: "th-TH", apple: true }]);
    expect(localStorage.getItem(PREF_KEYS.where)).toBe("apple");
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    act(() => engine.end());
    await press();
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    expect(engine.log.listens).toHaveLength(2);
  });

  it("an ask that opens while the question before audio leaves is open withdraws it: a late yes starts nothing (CodeRabbit, #531)", async () => {
    localStorage.setItem(PREF_KEYS.lang, "th-TH");
    const engine = standIn({ onDevice: false });
    const { ask } = box(engine);
    await press();
    expect(screen.getByTestId("voice-consent")).not.toBeNull();
    ask(true);
    await settle();
    await settle();
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    expect(engine.log.listens).toEqual([]);
  });

  it("a second press withdraws the first press's open question, so its late yes saves no consent (CodeRabbit, #531)", async () => {
    localStorage.setItem(PREF_KEYS.lang, "th-TH");
    const engine = standIn({ onDevice: false });
    box(engine);
    await press();
    expect(screen.getByTestId("voice-consent")).not.toBeNull();
    // pressed again while the first question is open: that question goes at once, before the new status read answers
    fireEvent.click(screen.getByTestId("chat-mic"));
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    await settle();
    await settle();
    expect(localStorage.getItem(PREF_KEYS.where)).toBeNull();
    expect(engine.log.listens).toEqual([]);
  });

  it("says why when it cannot listen, in words", async () => {
    const engine = standIn({ mic: "denied" });
    box(engine);
    await press();
    expect(screen.getByTestId("voice-mic-line").textContent).toContain("The microphone is off for Manut AI");
    expect(engine.log.listens).toEqual([]);
  });

  it("the rule: an ask that opens stops it at once, says the one sentence, and nothing heard after is kept or sent", async () => {
    const engine = standIn();
    const { send, ask, field } = box(engine);
    fireEvent.change(field(), { target: { value: "Pay" } });
    await press();
    act(() => engine.hear("the supplier"));
    ask(true);
    expect(engine.listening()).toBe(false);
    expect(engine.log.cancelled).toBe(1);
    expect(engine.log.spoken).toEqual([consentWords("en-US").askSpoken]);
    // no microphone while the ask waits, and what the platform still says goes nowhere
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    for (const word of ASSENT) act(() => engine.hear(word, true));
    // The cancelled recognition's own late result is delivered through its kept callback, which `hear` no longer reaches.
    for (const word of ASSENT) act(() => engine.late(word));
    expect(field().value).toBe("Pay the supplier");
    expect(send).not.toHaveBeenCalled();
    // decided with the card: the microphone is back, and it never speaks again for a mic that was idle
    ask(false);
    expect(screen.getByTestId("chat-mic")).not.toBeNull();
    ask(true);
    expect(engine.log.spoken).toHaveLength(1);
  });
});

describe("Home's pill, drawn", () => {
  it("clamps the shown words of a long dictation, so the microphone stays in the row (CodeRabbit, #531)", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/voiceui/voice.css"), "utf8");
    const rule = /\.vu-home-row > \.hs-ask > span \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("-webkit-line-clamp");
    expect(rule).toContain("overflow: hidden");
  });
});

describe("Home's pill", () => {
  function pill(engine: ReturnType<typeof standIn> | null, mic = true) {
    const onStart = vi.fn();
    render(
      <MobileHostProvider host={hostOf(engine?.engines ?? null)}>
        <HomeComposer words={f} state="start" mic={mic} onStart={onStart} />
      </MobileHostProvider>,
    );
    return onStart;
  }

  it("has no microphone without an engine, or where the host did not ask for one", () => {
    pill(null);
    expect(screen.queryByTestId("home-mic")).toBeNull();
    pill(standIn(), false);
    expect(screen.queryByTestId("home-mic")).toBeNull();
  });

  it("shows the words in the pill as they are heard, and hands them to New chat only when the pill is pressed", async () => {
    const engine = standIn();
    const onStart = pill(engine);
    expect(screen.getByTestId("home-composer").textContent).toContain(f["phone.askAnything"]);
    fireEvent.click(screen.getByTestId("home-mic"));
    await settle();
    await settle();
    act(() => engine.hear("plan the weekend sale"));
    expect(screen.getByTestId("home-composer").textContent).toContain("plan the weekend sale");
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("home-composer"));
    expect(onStart).toHaveBeenCalledExactlyOnceWith("plan the weekend sale");
    expect(engine.listening()).toBe(false);
  });

  it("never holds more than the first message takes: a longer dictation is cut at the limit (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const onStart = pill(engine);
    fireEvent.click(screen.getByTestId("home-mic"));
    await settle();
    await settle();
    act(() => engine.hear("a".repeat(MESSAGE_MAX + 500)));
    fireEvent.click(screen.getByTestId("home-composer"));
    const first = onStart.mock.calls[0]?.[0] as string;
    expect(first.length).toBeLessThanOrEqual(MESSAGE_MAX);
  });

  it("starts New chat with nothing when nothing was said", () => {
    const onStart = pill(standIn());
    fireEvent.click(screen.getByTestId("home-composer"));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(undefined);
  });
});

describe("voice mode", () => {
  /** Voice mode over a chat the test moves by hand, drawn as the Voice button and the line. */
  function mode(engine: ReturnType<typeof standIn>, first: Partial<VoiceChat> = {}) {
    const sent: string[] = [];
    let set: (chat: Partial<VoiceChat>) => void = () => undefined;
    function Rig() {
      const [chat, setChat] = useState<Partial<VoiceChat>>(first);
      set = setChat;
      const voice = useVoiceMode({ running: false, asking: false, answers: [], send: (text) => void sent.push(text), ...chat });
      return (
        <div>
          <button type="button" data-testid="go" onClick={() => void voice.start().then((on) => void (go.started = on))} />
          {voice.line}
          {voice.card}
        </div>
      );
    }
    const go = { started: null as boolean | null };
    render(
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Rig />
      </MobileHostProvider>,
    );
    return { sent, go, change: (chat: Partial<VoiceChat>) => act(() => set(chat)) };
  }
  const begin = async () => {
    fireEvent.click(screen.getByTestId("go"));
    await settle();
    await settle();
    await settle();
  };
  const line = () => screen.queryByTestId("voice-mode-line")?.textContent ?? "";

  it("listens, sends what was said on a pause of 1.8 seconds, reads the answer aloud without code blocks or addresses, and listens again", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { sent, change } = mode(engine);
    await begin();
    expect(engine.listening()).toBe(true);
    expect(line()).toContain("Listening in English");
    act(() => engine.hear("how are sales"));
    expect(line()).toContain("how are sales");
    act(() => void vi.advanceTimersByTime(PAUSE_MS - 500));
    expect(sent).toEqual([]);
    // Not stopped before the pause is over: stopping at one second would also leave nothing sent here.
    expect(engine.log.stopped).toBe(0);
    act(() => void vi.advanceTimersByTime(1000));
    expect(engine.log.stopped).toBe(1);
    act(() => engine.end());
    expect(sent).toEqual(["how are sales"]);
    expect(line()).toContain("Waiting for the answer");
    change({ running: true });
    change({ running: false, answers: [{ id: "a1", text: "Sales are up this week.\nSee https://example.com/report and `run it`.\n```\nrm -rf shop\n```\nThe best seller was iced coffee." }] });
    expect(engine.log.spoken).toHaveLength(1);
    expect(engine.log.spoken[0]).toContain("Sales are up");
    expect(engine.log.spoken[0]).not.toContain("https://");
    expect(engine.log.spoken[0]).not.toContain("`");
    // A fenced block is never read, and the prose around it still is. An inline span is read as the plain words it holds
    // (rules.test.ts, speakable): the backticks are only markup, and a short word in one is part of the sentence.
    expect(engine.log.spoken[0]).not.toContain("rm -rf");
    expect(engine.log.spoken[0]).toContain("The best seller was iced coffee.");
    expect(engine.log.spoken[0]).toContain("run it");
    expect(line()).toContain("Reading the answer aloud");
    await act(async () => engine.finishSpeaking());
    await settle();
    expect(engine.listening()).toBe(true);
    expect(engine.log.listens).toHaveLength(2);
  });

  it("stops listening at the chat's message limit and sends the words that fit, never a message the chat would refuse (CodeRabbit, #531)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { sent } = mode(engine, { max: 12 });
    await begin();
    act(() => engine.hear("Remind me to call the florist"));
    expect(engine.log.stopped).toBe(1);
    act(() => engine.end());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.length).toBeLessThanOrEqual(12);
    expect(sent[0]).toBe("Remind me to");
    vi.useRealTimers();
  });

  it("an ask that opens before the platform has begun aborts the start itself (CodeRabbit, #531)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn({}, { slowStart: true });
    const { change } = mode(engine);
    await begin();
    expect(engine.log.listens).toHaveLength(1);
    expect(engine.log.aborted).toBe(0);
    change({ asking: true });
    expect(engine.log.aborted).toBe(1);
    engine.begin();
    await settle();
    expect(engine.listening()).toBe(false);
    vi.useRealTimers();
  });

  it("Stop ends it: nothing listens and nothing reads", async () => {
    const engine = standIn();
    mode(engine);
    await begin();
    fireEvent.click(screen.getByTestId("voice-stop"));
    expect(engine.listening()).toBe(false);
    expect(engine.log.hushed).toBe(1);
    expect(screen.queryByTestId("voice-stop")).toBeNull();
  });

  it("the rule: an ask that opens while it listens stops it at once, says the sentence, and no 'yes' heard is sent", async () => {
    const engine = standIn();
    const { sent, change } = mode(engine);
    await begin();
    act(() => engine.hear("hello"));
    change({ asking: true });
    expect(engine.listening()).toBe(false);
    expect(engine.log.spoken).toEqual([consentWords("en-US").askSpoken]);
    expect(line()).toContain("There is something to approve");
    for (const word of ASSENT) act(() => engine.hear(word, true));
    expect(engine.listening()).toBe(false);
    expect(sent).toEqual([]);
  });

  it("the rule: an ask that opens between the pause and the last words sends nothing, even when the last words come", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { sent, change } = mode(engine);
    await begin();
    act(() => engine.hear("yes, approve it"));
    act(() => void vi.advanceTimersByTime(PAUSE_MS + 300));
    expect(engine.log.stopped).toBe(1);
    change({ asking: true });
    act(() => engine.end());
    // The cancelled session's own last words and end still arrive late; they must be refused.
    act(() => engine.late("yes, approve it"));
    act(() => void vi.advanceTimersByTime(PAUSE_MS * 3));
    expect(sent).toEqual([]);
    expect(engine.listening()).toBe(false);
  });

  it("the rule: an ask that opens while the answer is read stops the voice at once, and the answer is read after it is decided", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { sent, change } = mode(engine);
    await begin();
    act(() => engine.hear("send the broadcast"));
    act(() => void vi.advanceTimersByTime(PAUSE_MS + 300));
    act(() => engine.end());
    change({ running: true });
    change({ running: false, answers: [{ id: "a1", text: "I can do that. First I need your yes." }] });
    expect(engine.speaking()).toBe(true);
    const hushedBefore = engine.log.hushed;
    const spokenBefore = engine.log.spoken.length;
    change({ asking: true });
    // the answer was hushed in the same render, and all that is said now is the one sentence, said once
    expect(engine.log.hushed).toBeGreaterThan(hushedBefore);
    expect(engine.log.spoken).toHaveLength(spokenBefore + 1);
    expect(engine.log.spoken.at(-1)).toBe(consentWords("en-US").askSpoken);
    act(() => engine.finishSpeaking());
    expect(engine.listening()).toBe(false);
    expect(sent).toEqual(["send the broadcast"]);
    // decided with the card: it goes on, and listens when the agent's turn ends
    change({ asking: false, running: true });
    change({ running: false, answers: [{ id: "a1", text: "I can do that. First I need your yes." }, { id: "a2", text: "Done. It went out." }] });
    expect(engine.log.spoken.at(-1)).toContain("Done");
  });

  it("does not start while an ask waits", async () => {
    const engine = standIn();
    const { go } = mode(engine, { asking: true });
    await begin();
    expect(go.started).toBe(false);
    expect(engine.log.listens).toEqual([]);
    // it says why, in the line and aloud, once, and listens to nothing
    expect(line()).toContain("There is something to approve");
    expect(engine.log.spoken).toEqual([consentWords("en-US").askSpoken]);
  });

  it("an ask that opens while the question before audio leaves is open withdraws it, and a late yes starts nothing (CodeRabbit, #531)", async () => {
    localStorage.setItem(PREF_KEYS.lang, "th-TH");
    const engine = standIn({ onDevice: false });
    const { go, change } = mode(engine);
    await begin();
    expect(screen.getByTestId("voice-consent")).not.toBeNull();
    change({ asking: true });
    await settle();
    await settle();
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    expect(go.started).toBe(false);
    expect(engine.log.listens).toEqual([]);
  });

  it("does not start when the question before audio leaves is answered 'Not now'", async () => {
    localStorage.setItem(PREF_KEYS.lang, "th-TH");
    const engine = standIn({ onDevice: false });
    const { go } = mode(engine);
    await begin();
    fireEvent.click(screen.getByTestId("voice-consent-no"));
    await settle();
    await settle();
    expect(go.started).toBe(false);
    expect(engine.log.listens).toEqual([]);
  });
});

describe("Call, on a chat", () => {
  const approval = (id: string): ApprovalAsk => ({ kind: "approval", id, revision: 1, open: true, ts: SEC - 10, title: "Send a LINE broadcast", command: "line push --all", offers: ["once", "deny"] });
  const chatView = (over: { state?: string; messages?: MessageView[]; asks?: ApprovalAsk[]; loaded?: boolean; current?: boolean } = {}): MacView => {
    const open: OpenChat = {
      view: { chat: "agent:kit", title: "Shop launch plan", state: over.state ?? "done", step: null, messages: over.messages ?? [], asks: over.asks ?? [] },
      asks: new Map(),
      stopping: false,
      stopNote: null,
      loaded: over.loaded ?? true,
      current: over.current ?? true,
      asOf: NOW,
      slow: false,
    } as unknown as OpenChat;
    return { phase: "paired", link: "live", down: null, confirmedAt: NOW, cleared: false, forgotten: false, chats: [], listed: true, open, chatGone: false, forgetting: false, notify: null, machine: null, projects: [], operation: { busy: false, note: null, confirm: null } } as unknown as MacView;
  };

  function call(engine: ReturnType<typeof standIn>) {
    const spies = { sendMessage: vi.fn(async () => ({ t: "done" })), allowOnce: vi.fn(async () => undefined), no: vi.fn(async () => undefined), answer: vi.fn(async () => undefined), stop: vi.fn(async () => undefined) };
    const set = vi.fn();
    const ui = (view: MacView, on: boolean, may = true) => (
      <MobileHostProvider host={hostOf(engine.engines)}>
        <ChatPage s={s} words={f} remote={{ view, may: () => may, ...spies } as unknown as MacRemote} place={{ host: "mac", chat: "agent:kit" }} now={NOW} call={{ on, set }} />
      </MobileHostProvider>
    );
    const view = render(ui(chatView(), false));
    return { spies, set, show: (v: MacView, on = true, may = true) => view.rerender(ui(v, on, may)), unmount: view.unmount };
  }

  it("withholds the microphone until the chat is loaded and current, since an ask may already wait on the Mac (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const { show } = call(engine);
    show(chatView({ loaded: false }), false);
    await settle();
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    show(chatView({ current: false }), false);
    await settle();
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    show(chatView(), false);
    await settle();
    expect(screen.getByTestId("chat-mic")).not.toBeNull();
  });

  it("runs voice mode on this chat: what is said goes through the chat's own send, with its receipt", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { spies, show } = call(engine);
    show(chatView());
    await settle();
    await settle();
    await settle();
    expect(engine.listening()).toBe(true);
    act(() => engine.hear("any news"));
    act(() => void vi.advanceTimersByTime(PAUSE_MS + 300));
    act(() => engine.end());
    expect(spies.sendMessage).toHaveBeenCalledExactlyOnceWith("any news");
    expect(screen.getByTestId("voice-mode-line")).not.toBeNull();
  });

  it("the rule: an approval that opens in the chat stops listening and reading, and 'yes' heard settles nothing", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { spies, show } = call(engine);
    show(chatView());
    await settle();
    await settle();
    await settle();
    act(() => engine.hear("yes"));
    show(chatView({ asks: [approval("a1")] }));
    expect(engine.listening()).toBe(false);
    expect(engine.log.spoken).toEqual([consentWords("en-US").askSpoken]);
    for (const word of ASSENT) act(() => engine.hear(word, true));
    act(() => void vi.advanceTimersByTime(PAUSE_MS * 3));
    expect(spies.sendMessage).not.toHaveBeenCalled();
    expect(spies.allowOnce).not.toHaveBeenCalled();
    expect(spies.no).not.toHaveBeenCalled();
    expect(spies.answer).not.toHaveBeenCalled();
    // the card is the person's, as always, and the composer's microphone is gone while it waits
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    expect(screen.getByTestId("voice-mode-line").textContent).toContain("There is something to approve");
  });

  it("gives the flag back when voice mode is stopped, so the Call button shows what is true", async () => {
    const engine = standIn();
    const { set, show } = call(engine);
    show(chatView());
    await settle();
    await settle();
    await settle();
    fireEvent.click(screen.getByTestId("voice-stop"));
    expect(set).toHaveBeenCalledWith(false);
  });

  it("turning Call off while the question before audio leaves is open withdraws it: a late yes starts nothing (CodeRabbit, #531)", async () => {
    localStorage.setItem(PREF_KEYS.lang, "th-TH");
    const engine = standIn({ onDevice: false });
    const { show } = call(engine);
    show(chatView());
    await settle();
    await settle();
    expect(screen.getByTestId("voice-consent")).not.toBeNull();
    show(chatView(), false);
    await settle();
    await settle();
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    expect(engine.log.listens).toEqual([]);
  });

  it("stops when the chat can no longer be answered, and what was heard is not sent (CodeRabbit, #531)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { spies, set, show } = call(engine);
    show(chatView());
    await settle();
    await settle();
    await settle();
    act(() => engine.hear("any news"));
    const down = chatView();
    (down as unknown as { link: string }).link = "down";
    show(down);
    expect(engine.listening()).toBe(false);
    expect(set).toHaveBeenCalledWith(false);
    act(() => void vi.advanceTimersByTime(PAUSE_MS * 3));
    expect(spies.sendMessage).not.toHaveBeenCalled();
  });

  it("leaving the screen while the status is read starts nothing afterwards (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const status = engine.engines.ears.status;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((open) => void (release = open));
    engine.engines.ears.status = async (lang) => {
      await gate;
      return status(lang);
    };
    const { show, unmount } = call(engine);
    show(chatView());
    await settle();
    unmount();
    release();
    await settle();
    await settle();
    await settle();
    expect(engine.log.listens).toEqual([]);
  });

  it("a send answered before the Mac shows the turn is not read as a turn that ended, so it keeps waiting for the answer (CodeRabbit, #531)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { spies, show } = call(engine);
    let answer: (a: { t: string }) => void = () => undefined;
    spies.sendMessage.mockImplementation(() => new Promise<{ t: string }>((done) => void (answer = done)));
    show(chatView());
    await settle();
    await settle();
    await settle();
    act(() => engine.hear("any news"));
    act(() => void vi.advanceTimersByTime(PAUSE_MS + 300));
    act(() => engine.end());
    await settle();
    // the send is on its way; the Mac then answers it `done` with the chat not yet showing a turn
    answer({ t: "done" });
    await settle();
    await settle();
    expect(engine.log.listens).toHaveLength(1);
    expect(screen.getByTestId("voice-mode-line").textContent).toContain(screenWords.waiting);
  });

  it("readiness lost while the first start is still waiting on the status read turns Call off, and it can start again (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const status = engine.engines.ears.status;
    const releases: (() => void)[] = [];
    engine.engines.ears.status = async (lang) => {
      await new Promise<void>((open) => void releases.push(open));
      return status(lang);
    };
    const { set, show } = call(engine);
    show(chatView());
    await settle();
    const down = chatView();
    (down as unknown as { link: string }).link = "down";
    show(down);
    expect(set).toHaveBeenCalledWith(false);
    releases[0]?.();
    await settle();
    await settle();
    expect(engine.log.listens).toEqual([]);
    // the connection returns and Call is asked for again: it starts, since the stale start no longer blocks it
    show(chatView(), false);
    show(chatView(), true);
    await settle();
    releases[1]?.();
    await settle();
    await settle();
    await settle();
    expect(engine.listening()).toBe(true);
  });

  it("a send still travelling after the chat echoed it keeps voice mode waiting, not giving up at the echo (CodeRabbit, #531)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const engine = standIn();
    const { spies, show } = call(engine);
    spies.sendMessage.mockImplementation(() => new Promise<{ t: string }>(() => undefined));
    show(chatView());
    await settle();
    await settle();
    await settle();
    act(() => engine.hear("any news"));
    act(() => void vi.advanceTimersByTime(PAUSE_MS + 300));
    act(() => engine.end());
    await settle();
    // the chat shows the message already, so its receipt is gone, while the send itself has not answered
    show(chatView({ messages: [{ id: "u1", role: "user", text: "any news", ts: SEC }] }));
    await settle();
    act(() => void vi.advanceTimersByTime(60_000));
    expect(engine.log.listens).toHaveLength(1);
    expect(screen.getByTestId("voice-mode-line").textContent).toContain(screenWords.waiting);
  });

  it("a grant taken away while Call runs ends it, and what was heard is not sent (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const { spies, set, show } = call(engine);
    show(chatView());
    await settle();
    await settle();
    await settle();
    expect(engine.listening()).toBe(true);
    act(() => engine.hear("any news"));
    show(chatView(), true, false);
    expect(engine.listening()).toBe(false);
    expect(set).toHaveBeenCalledWith(false);
    expect(spies.sendMessage).not.toHaveBeenCalled();
  });

  it("a start cancelled while the status is read does not turn off the newer Call that replaced it (CodeRabbit, #531)", async () => {
    const engine = standIn();
    const status = engine.engines.ears.status;
    const releases: (() => void)[] = [];
    engine.engines.ears.status = async (lang) => {
      await new Promise<void>((open) => void releases.push(open));
      return status(lang);
    };
    const { set, show } = call(engine);
    show(chatView());
    await settle();
    show(chatView(), false);
    await settle();
    show(chatView(), true);
    await settle();
    // the first status read now answers: its start was cancelled, and must not clear the flag the second one holds
    releases[0]?.();
    await settle();
    await settle();
    releases[1]?.();
    await settle();
    await settle();
    await settle();
    expect(set).not.toHaveBeenCalledWith(false);
    expect(engine.log.listens).toHaveLength(1);
    expect(engine.listening()).toBe(true);
  });

  it("turning Call off while the status is read never opens the question for the cancelled start (CodeRabbit, #531)", async () => {
    localStorage.setItem(PREF_KEYS.lang, "th-TH");
    const engine = standIn({ onDevice: false });
    const status = engine.engines.ears.status;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((open) => void (release = open));
    engine.engines.ears.status = async (lang) => {
      await gate;
      return status(lang);
    };
    const { show } = call(engine);
    show(chatView());
    await settle();
    show(chatView(), false);
    await settle();
    release();
    await settle();
    await settle();
    await settle();
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    expect(engine.log.listens).toEqual([]);
  });

  it("a status read that fails turns Call off with a note, instead of leaving it on unheard (CodeRabbit, #531)", async () => {
    const engine = standIn();
    engine.engines.ears.status = async () => {
      throw new Error("plugin_down");
    };
    const { set, show } = call(engine);
    show(chatView());
    await settle();
    await settle();
    await settle();
    expect(set).toHaveBeenCalledWith(false);
    expect(engine.log.listens).toEqual([]);
    expect(screen.getByTestId("voice-mode-line").textContent).toContain(screenWords.refusals.failed);
  });

  it("does not start until the chat has loaded and can be answered", async () => {
    const engine = standIn();
    const { show } = call(engine);
    const view = chatView();
    (view as unknown as { link: string }).link = "down";
    show(view);
    await settle();
    await settle();
    expect(engine.log.listens).toEqual([]);
  });
});
