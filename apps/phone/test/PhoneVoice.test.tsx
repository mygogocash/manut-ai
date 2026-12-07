// Voice on the phone's screens (item 346b), over the pretend Mac and a stand-in for the voice plugin: Home's Voice and the
// microphone in its pill, Call on the Manut chat, and the rule that voice never answers an ask. The plugin itself is item 346a's
// (voice.test.ts); here it is replaced, so no microphone is needed and every claim is about what the screens did with it.
import type { MacBackend, MacLink, Message } from "@manut/machine-client";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { practiceBackend } from "@manut/mobile-ui";
import { standIn } from "../../../packages/mobile-ui/test/voiceStandIn";
import { PHONE_MOST, grantFloor } from "../src/grantFloor";
import { PhoneFrame } from "../src/host";
import { phoneStrings, phoneWords } from "../src/strings";
import { quickTimers, withNormalTimers } from "./quickTimers";

const held = vi.hoisted(() => ({ engines: null as unknown }));
vi.mock("../src/voice", () => ({ phoneVoice: () => held.engines }));

const s = phoneStrings();

function recording(backend: MacBackend, sent: Message[]): MacBackend {
  return {
    ...backend,
    connect: async (mac) => {
      const opened = await backend.connect(mac);
      if (!opened.ok) return opened;
      const link = opened.link;
      const spy: MacLink = {
        get road() {
          return link.road ?? null;
        },
        request: async (message, ms) => {
          sent.push(message);
          return link.request(message, ms);
        },
        close: () => link.close(),
        onEvent: null,
        onEnd: null,
        onRoad: null,
      };
      link.onEvent = (message) => spy.onEvent?.(message);
      link.onEnd = (end) => spy.onEnd?.(end);
      link.onRoad = (road) => spy.onRoad?.(road);
      return { ok: true, link: spy };
    },
  };
}

function show() {
  const pretend = practiceBackend({ paired: true, grant: PHONE_MOST, timers: quickTimers });
  const sent: Message[] = [];
  render(<PhoneFrame s={s} words={phoneWords} backend={withNormalTimers(recording(grantFloor(pretend), sent))} practice={pretend} />);
  return { sent };
}
const home = async () => {
  // the app opens on the chat that needs the person, with its sheet up: later on the sheet, then the Home tab
  fireEvent.click(await screen.findByTestId("phone-sheet-later"));
  fireEvent.click(screen.getByTestId("shell-tab-home"));
};

beforeEach(() => {
  localStorage.setItem("manut.voice.lang", "en-US");
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  held.engines = null;
});

describe("without a voice engine", () => {
  it("shows no microphone, no Voice and no Call: Home's top right stays New chat", async () => {
    show();
    await home();
    expect(screen.queryByTestId("home-voice")).toBeNull();
    expect(screen.queryByTestId("home-mic")).toBeNull();
    expect(screen.getByTestId("phone-new")).not.toBeNull();
  });
});

describe("with the phone's voice", () => {
  it("shows a microphone in Home's pill where the person may start a chat, and Voice only where the Manut chat can be sent to", async () => {
    held.engines = standIn().engines;
    show();
    await home();
    expect(screen.getByTestId("home-mic")).not.toBeNull();
    // the practice Mac's sample chats are read-only here (a message is sent only into a chat the phone started), so voice mode
    // has nowhere to send: no Voice button, and Home's top right stays New chat
    expect(screen.queryByTestId("home-voice")).toBeNull();
    expect(screen.getByTestId("phone-new")).not.toBeNull();
  });

  it("the pill's microphone puts the words in the pill and carries them into New chat's first message, sending nothing", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const { sent } = show();
    await home();
    fireEvent.click(screen.getByTestId("home-mic"));
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    act(() => engine.hear("order flowers for Friday"));
    expect(screen.getByTestId("home-composer").textContent).toContain("order flowers for Friday");
    fireEvent.click(screen.getByTestId("home-composer"));
    const first = (await screen.findByLabelText(s.mac.firstMessage)) as HTMLTextAreaElement;
    expect(first.value).toBe("order flowers for Friday");
    expect(engine.listening()).toBe(false);
    expect(sent.filter((message) => message.t === "send" || message.t === "start")).toEqual([]);
  });

  it("the rule: nothing heard on Home sends or settles anything, whatever is said", async () => {
    const engine = standIn();
    held.engines = engine.engines;
    const { sent } = show();
    await home();
    fireEvent.click(screen.getByTestId("home-mic"));
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    for (const word of ["yes", "allow", "approve", "ใช่", "อนุญาต"]) act(() => engine.hear(word, true));
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    // the words only sit in the pill; the pretend Mac was asked nothing that answers, starts or sends
    expect(sent.filter((message) => ["allow", "reply", "send", "start", "stop"].includes(String(message.t)))).toEqual([]);
    expect(screen.getByTestId("phone-home-needs")).not.toBeNull();
  });
});

describe("the question before audio leaves the phone", () => {
  it("names Apple's servers, not the browser's speech service, for a language the phone cannot recognize itself (CodeRabbit, #531)", async () => {
    held.engines = standIn({ onDevice: false }).engines;
    show();
    await home();
    fireEvent.click(screen.getByTestId("home-mic"));
    const card = await screen.findByTestId("voice-consent");
    expect(card.textContent).toContain("Apple's servers");
    expect(card.textContent).not.toContain("this browser");
  });
});
