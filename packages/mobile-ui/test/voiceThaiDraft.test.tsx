// Behavioral tests for UX H02 (#1151): Thai voice input editable until explicit send on mobile/web composer.
// Covers: partial + final Thai transcripts at mid-text cursor, Thai combining marks preserved,
// explicit Stop vs Cancel (restoring pre-dictation text), Retry on permission denial / mid-stream drop,
// polite readiness announcement, late callback blocked after chat/workspace switch, and IME Enter guard.
import { PREF_KEYS, type HearCallbacks, type HearStatus, type VoiceEngines } from "@manut/voice";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Composer } from "../src/chat/Composer";
import { MobileHostProvider, type MobileHost } from "../src/host";

function fakeVoiceEngine(initial: Partial<HearStatus> = {}) {
  let currentStatus: Partial<HearStatus> = { ...initial };
  let active: HearCallbacks | null = null;
  let last: HearCallbacks | null = null;
  let listening = false;
  let finishStop: (() => void) | null = null;
  const engines: VoiceEngines = {
    ears: {
      status: async (lang) => ({
        lang,
        supported: true,
        available: true,
        onDevice: false,
        speech: "allowed",
        mic: "allowed",
        ...currentStatus,
      }),
      async listen(_lang, apple, cb) {
        active = cb;
        last = cb;
        listening = true;
        return {
          route: apple ? "browser" : "onDevice",
          stop() {
            finishStop = () => {
              listening = false;
              const end = active;
              active = null;
              finishStop = null;
              end?.ended();
            };
          },
          cancel() {
            listening = false;
            active = null;
            finishStop = null;
          },
        };
      },
    },
    mouth: {
      voices: () => [],
      speak(_t, _l, _v, end) {
        end();
      },
      cancel() {},
    },
  };
  return {
    engines,
    setStatus: (next: Partial<HearStatus>) => {
      currentStatus = { ...currentStatus, ...next };
    },
    hear: (text: string, final = false) => active?.heard(text, final),
    end: () => finishStop?.(),
    drop: (error: string) => {
      listening = false;
      const cb = active;
      active = null;
      finishStop = null;
      cb?.ended(error);
    },
    late: (text: string) => {
      last?.heard(text, true);
      last?.ended();
    },
    listening: () => listening,
  };
}

const hostOf = (voice: VoiceEngines | null): MobileHost => ({ YourMac: () => null, voice, voicePlatform: "web" });
const settle = () =>
  act(async () => {
    await Promise.resolve();
  });

beforeEach(() => {
  localStorage.setItem(PREF_KEYS.lang, "th-TH");
  localStorage.setItem(PREF_KEYS.where, "apple");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Thai voice draft editing and safety (#1151)", () => {
  it("inserts partial and final Thai transcripts at the cursor, announces readiness on Stop, and never auto-sends", async () => {
    const engine = fakeVoiceEngine();
    const send = vi.fn();
    render(
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={send} mic={{ asking: false, scopeKey: "shop-1:manut" }} />
      </MobileHostProvider>,
    );

    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    const base = "ลูกค้าชื่อ  ราคา 350 บาท";
    fireEvent.change(field, { target: { value: base } });
    const cursorAt = "ลูกค้าชื่อ ".length;
    field.setSelectionRange(cursorAt, cursorAt);

    fireEvent.click(screen.getByTestId("chat-mic"));
    await settle();
    await settle();

    // Listening shows explicit Stop and Cancel actions
    expect(screen.getByTestId("voice-mic-stop")).not.toBeNull();
    expect(screen.getByTestId("voice-mic-cancel")).not.toBeNull();

    // Partial then final Thai transcript with combining tone marks inserts cleanly at cursor
    act(() => engine.hear("คุณแก้ว"));
    expect(field.value).toBe("ลูกค้าชื่อ คุณแก้ว ราคา 350 บาท");
    act(() => engine.hear("คุณแก้วตา", true));
    expect(field.value).toBe("ลูกค้าชื่อ คุณแก้วตา ราคา 350 บาท");

    // Pressing Stop finishes dictation, keeps draft editable, announces readiness, and NEVER submits
    fireEvent.click(screen.getByTestId("voice-mic-stop"));
    act(() => engine.end());
    expect(send).not.toHaveBeenCalled();
    expect(field.value).toBe("ลูกค้าชื่อ คุณแก้วตา ราคา 350 บาท");
    expect(screen.getByTestId("voice-ready")).not.toBeNull();

    // User can correct a price before explicitly sending
    fireEvent.change(field, { target: { value: "ลูกค้าชื่อ คุณแก้วตา ราคา 390 บาท" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("ลูกค้าชื่อ คุณแก้วตา ราคา 390 บาท");
  });

  it("Cancel restores exact pre-dictation text, and denied permission or mid-stream drop preserves previous text with Retry", async () => {
    const engine = fakeVoiceEngine();
    const send = vi.fn();
    render(
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={send} mic={{ asking: false, scopeKey: "shop-1:manut" }} />
      </MobileHostProvider>,
    );
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "ออเดอร์คุณนุ่น 2 กล่อง" } });

    // Start, speak partial words, then press Cancel -> exact pre-dictation text restored
    fireEvent.click(screen.getByTestId("chat-mic"));
    await settle();
    await settle();
    act(() => engine.hear("ส่งวันศุกร์"));
    expect(field.value).toBe("ออเดอร์คุณนุ่น 2 กล่อง ส่งวันศุกร์");
    fireEvent.click(screen.getByTestId("voice-mic-cancel"));
    expect(field.value).toBe("ออเดอร์คุณนุ่น 2 กล่อง");
    expect(send).not.toHaveBeenCalled();

    // Mid-stream drop preserves previous text and surfaces Retry button
    fireEvent.click(screen.getByTestId("chat-mic"));
    await settle();
    await settle();
    act(() => engine.hear("เพิ่มน้ำแข็ง"));
    act(() => engine.drop("unavailable"));
    expect(field.value).toContain("ออเดอร์คุณนุ่น 2 กล่อง");
    expect(screen.getByTestId("voice-retry")).not.toBeNull();

    // Permission denial preserves previous text and offers Retry
    engine.setStatus({ mic: "denied" });
    fireEvent.click(screen.getByTestId("voice-retry"));
    await settle();
    await settle();
    expect(field.value).toContain("ออเดอร์คุณนุ่น 2 กล่อง");
    expect(screen.getByTestId("voice-mic-line").textContent).toContain("microphone");
    expect(screen.getByTestId("voice-retry")).not.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("blocks late transcript callbacks after switching chat or workspace scope", async () => {
    const engine = fakeVoiceEngine();
    const send = vi.fn();
    const view = render(
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={send} mic={{ asking: false, scopeKey: "shop-a:chat-1" }} />
      </MobileHostProvider>,
    );
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "ข้อความร้าน A" } });
    fireEvent.click(screen.getByTestId("chat-mic"));
    await settle();
    await settle();
    expect(engine.listening()).toBe(true);

    // Switch workspace/chat scope while listening: drops mic immediately and ignores any late transcript callback
    view.rerender(
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={send} mic={{ asking: false, scopeKey: "shop-b:chat-2" }} />
      </MobileHostProvider>,
    );
    expect(engine.listening()).toBe(false);
    act(() => engine.late("ข้อความหลงมาจากร้าน A"));
    expect(field.value).not.toContain("ข้อความหลงมาจากร้าน A");
    expect(send).not.toHaveBeenCalled();
  });

  it("ignores Cmd/Ctrl+Enter while IME composition is active so composing Thai or CJK text never submits", () => {
    const engine = fakeVoiceEngine();
    const send = vi.fn();
    render(
      <MobileHostProvider host={hostOf(engine.engines)}>
        <Composer label="Message" sendLabel="Send" locked={false} send={send} mic={{ asking: false }} />
      </MobileHostProvider>,
    );
    const field = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "กำลังพิมพ์" } });

    // Native isComposing=true on Cmd+Enter must NOT submit
    const composingEvent = new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true });
    Object.defineProperty(composingEvent, "isComposing", { value: true });
    fireEvent(field, composingEvent);
    expect(send).not.toHaveBeenCalled();

    // keyCode 229 (IME Process key) must NOT submit either
    fireEvent.keyDown(field, { key: "Enter", metaKey: true, keyCode: 229 });
    expect(send).not.toHaveBeenCalled();

    // Non-composing Cmd+Enter submits normally
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("กำลังพิมพ์");
  });
});
