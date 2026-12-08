// Full-stack UI test of pending native voice listen cancellation on the iPhone (item 346c): mounts the real shared
// Composer and useVoiceMode hooks over the real phoneVoice() Tauri bridge (not a stand-in), holds the native
// `plugin:manut-voice|listen` call pending, opens an approval ask, and proves native `stop` fires in that same commit
// so microphone capture stops or never starts and nothing heard settles an ask.
import { MobileHostProvider, type MobileHost } from "@manut/mobile-ui";
import { ASSENT, PREF_KEYS, voiceWords as consentWords } from "@manut/voice";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Composer } from "../../../packages/mobile-ui/src/chat/Composer";
import { useVoiceMode, type VoiceChat } from "../../../packages/mobile-ui/src/voiceui";

type Message = Record<string, unknown>;

const native = vi.hoisted(() => {
  class FakeChannel {
    onmessage: (m: never) => void = () => {};
    send(m: Message) {
      queueMicrotask(() => (this.onmessage as (m: Message) => void)(m));
    }
  }
  type PendingStart = {
    id: number;
    token: string | null;
    channel: FakeChannel;
    resolve: (v: { id: number; route: "onDevice" | "apple" }) => void;
    reject: (e: { message: string; code: string }) => void;
  };
  const state = {
    nextId: 1,
    listenTokens: [] as (string | null)[],
    stopCalls: [] as { id?: number; token?: string; keep: boolean }[],
    spokenParts: [] as string[][],
    pending: null as PendingStart | null,
    live: null as { id: number; token: string | null; channel: FakeChannel } | null,
    capturing: false,
    captureStarts: 0,
    holdBeforeCapture: true,
    holdReplyAfterCapture: false,
    pendingReply: null as (() => void) | null,
  };
  function releasePending() {
    const p = state.pending;
    if (!p) return;
    state.pending = null;
    state.live = { id: p.id, token: p.token, channel: p.channel };
    state.capturing = true;
    state.captureStarts += 1;
    p.resolve({ id: p.id, route: "onDevice" });
  }
  async function invoke(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const name = command.replace("plugin:manut-voice|", "");
    switch (name) {
      case "status":
        return { lang: args.lang, supported: true, available: true, onDevice: true, speech: "allowed", mic: "allowed" };
      case "voices":
        return { voices: [] };
      case "speak":
        state.spokenParts.push(args.parts as string[]);
        return;
      case "hush":
        return;
      case "listen": {
        const token = typeof args.token === "string" && args.token.trim() ? args.token.trim() : null;
        state.listenTokens.push(token);
        const id = state.nextId++;
        const channel = args.onSaid as FakeChannel;
        if (state.holdBeforeCapture) {
          return new Promise((resolve, reject) => {
            state.pending = { id, token, channel, resolve, reject };
          });
        }
        state.live = { id, token, channel };
        state.capturing = true;
        state.captureStarts += 1;
        if (state.holdReplyAfterCapture) {
          return new Promise((resolve) => {
            state.pendingReply = () => resolve({ id, route: "onDevice" });
          });
        }
        return { id, route: "onDevice" };
      }
      case "stop": {
        const id = typeof args.id === "number" ? args.id : undefined;
        const token = typeof args.token === "string" && args.token.trim() ? args.token.trim() : undefined;
        const keep = Boolean(args.keep);
        state.stopCalls.push({ ...(id !== undefined ? { id } : {}), ...(token !== undefined ? { token } : {}), keep });
        if (state.pending && ((id !== undefined && state.pending.id === id) || (token !== undefined && state.pending.token === token))) {
          const p = state.pending;
          state.pending = null;
          p.reject({ message: "aborted", code: "aborted" });
          return;
        }
        if (state.live && ((id !== undefined && state.live.id === id) || (token !== undefined && state.live.token === token))) {
          state.capturing = false;
          if (!keep) state.live = null;
        }
        return;
      }
      default:
        throw new Error(`unexpected command ${command}`);
    }
  }
  return { FakeChannel, state, invoke, releasePending };
});

vi.mock("@tauri-apps/api/core", () => ({ Channel: native.FakeChannel, invoke: native.invoke }));

const { phoneEars, phoneMouth } = await import("../src/voice");

const flush = () =>
  act(async () => {
    await Promise.resolve();
  });

function host(): MobileHost {
  return {
    YourMac: () => null,
    voice: { ears: phoneEars(), mouth: phoneMouth() },
    voicePlatform: "iphone",
  };
}

beforeEach(() => {
  localStorage.setItem(PREF_KEYS.lang, "en-US");
  Object.assign(native.state, {
    nextId: 1,
    listenTokens: [],
    stopCalls: [],
    spokenParts: [],
    pending: null,
    live: null,
    capturing: false,
    captureStarts: 0,
    holdBeforeCapture: true,
    holdReplyAfterCapture: false,
    pendingReply: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("opening an approval ask while native phone listen is still starting (item 346c)", () => {
  it("voice mode calls native stop in the same commit when an ask opens during pending listen, stopping capture and sending nothing", async () => {
    // Capture has already begun on the native side while Started is still in flight across IPC.
    native.state.holdBeforeCapture = false;
    native.state.holdReplyAfterCapture = true;
    const sent: string[] = [];
    const settled = vi.fn();
    let setAsking: (asking: boolean) => void = () => undefined;
    let stopCallsAtLayout: Array<{ id?: number; token?: string; keep: boolean }> = [];

    function VoiceRig() {
      const [asking, updateAsking] = useState(false);
      setAsking = updateAsking;
      const chat: VoiceChat = { running: false, asking, answers: [], send: (text) => void sent.push(text) };
      const voice = useVoiceMode(chat);
      // Runs right after useVoiceMode's own layout effect, before any passive useEffect fires.
      useLayoutEffect(() => {
        if (asking) stopCallsAtLayout = [...native.state.stopCalls];
      }, [asking]);
      return (
        <div>
          <button type="button" data-testid="start-call" onClick={() => void voice.start()} />
          {asking ? <button type="button" data-testid="approve-card" onClick={settled}>Approve</button> : null}
          {voice.line}
        </div>
      );
    }

    render(
      <MobileHostProvider host={host()}>
        <VoiceRig />
      </MobileHostProvider>,
    );

    fireEvent.click(screen.getByTestId("start-call"));
    await flush();
    await flush();

    // Native listen has been invoked and capture started, but the JS listen promise has not resolved yet.
    expect(native.state.listenTokens).toHaveLength(1);
    const token = native.state.listenTokens[0]!;
    expect(native.state.capturing).toBe(true);
    expect(native.state.pendingReply).not.toBeNull();
    const channel = native.state.live!.channel;

    // An approval ask opens right now while listen is still pending.
    act(() => setAsking(true));

    // Native stop was sent synchronously during the layout phase of the commit that rendered the ask, before passive effects.
    expect(stopCallsAtLayout).toEqual([{ token, keep: false }]);
    expect(native.state.stopCalls).toEqual([{ token, keep: false }]);
    expect(native.state.capturing).toBe(false);
    expect(screen.getByTestId("voice-mode-line").textContent).toContain("There is something to approve");
    expect(native.state.spokenParts.at(-1)).toEqual([consentWords("en-US").askSpoken]);

    // The delayed Started reply and late assent words arrive afterwards: capture stays off, nothing sends, no ask settles.
    native.state.pendingReply?.();
    for (const word of ASSENT) channel.send({ kind: "heard", id: 1, text: word, final: true });
    await flush();
    await flush();
    expect(native.state.capturing).toBe(false);
    expect(sent).toEqual([]);
    expect(settled).not.toHaveBeenCalled();
  });

  it("composer microphone calls native stop in the same commit when an ask opens during pending listen and prevents capture", async () => {
    const send = vi.fn();
    const stableHost = host();
    let stopCallsAtLayout: Array<{ id?: number; token?: string; keep: boolean }> = [];

    function LayoutProbe({ asking }: { asking: boolean }) {
      // Mounted after Composer so this layout effect runs right after Composer's mic layout effect, before passive effects.
      useLayoutEffect(() => {
        if (asking) stopCallsAtLayout = [...native.state.stopCalls];
      }, [asking]);
      return null;
    }

    const ui = (asking: boolean) => (
      <MobileHostProvider host={stableHost}>
        <Composer label="Message" sendLabel="Send" locked={false} send={send} mic={{ asking }} />
        <LayoutProbe asking={asking} />
      </MobileHostProvider>
    );
    const view = render(ui(false));

    fireEvent.click(screen.getByTestId("chat-mic"));
    await flush();
    await flush();

    expect(native.state.listenTokens).toHaveLength(1);
    const token = native.state.listenTokens[0]!;
    expect(native.state.pending).not.toBeNull();
    expect(native.state.captureStarts).toBe(0);

    // Opening an ask while listen is awaiting native startup aborts it during the layout commit before passive effects.
    view.rerender(ui(true));
    expect(stopCallsAtLayout).toEqual([{ token, keep: false }]);
    expect(native.state.stopCalls).toEqual([{ token, keep: false }]);
    expect(native.state.pending).toBeNull();
    expect(native.state.capturing).toBe(false);
    expect(screen.queryByTestId("chat-mic")).toBeNull();
    expect(native.state.spokenParts.at(-1)).toEqual([consentWords("en-US").askSpoken]);

    // Attempting to finish the aborted pending start activates nothing and leaves the box untouched.
    native.releasePending();
    await flush();
    expect(native.state.captureStarts).toBe(0);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
    expect(send).not.toHaveBeenCalled();
  });
});
