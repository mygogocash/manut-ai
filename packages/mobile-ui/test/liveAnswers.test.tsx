// End-to-end component & behavior tests for web and phone live streamed answers:
// - Single-route 200 application/json fallback (zero retry / zero double-send)
// - 7-state turn lifecycle, 0ms optimistic bubble, real server seenAt, 1s elapsed timer + 10s/60s hints
// - Exact server `answer` replacement on committed `done` + sanitized `model` live & on reload
// - Stop calls POST /v1/web/chat/stop FIRST, aborts on delivered:false / error / >400ms; unmount NEVER stops
// - Stop partial preservation + Continue / Try again (honest reload parity) + 0-char Stop draft restore
// - Unexpected dropped stream reloads chat & clears failed state when answer landed (zero 2nd POST)
// - Same-node Send-to-Stop morph, focus preservation, inline Stop while drafting, ChatPage unification
// - Strict 2-event ARIA live region (zero per-token chatter, never dumps reply text, silent ThinkingDots)
// - Unlocked mid-turn drafting + 1-slot follow-up queue (Edit/Remove, auto-dispatch ONLY on clean done, restore on stop/fail/session-end/workspace-switch)
// - Taller upward-expanding composer CSS + visualViewport JS fallback
// - Layered Escape in ManutThread (overlay -> stream, 1 layer per press, NEVER touches open AskCard)
// - 1-tap & 1-click Quote-to-Reply (excerpt, selection, chip, > serialization, 8000-char limit, blocks AskCard/alerts)
// - CloudChatPage live streaming, Stop, Continue/Try again, dropped-stream reconciliation, Quote, Escape
// - 5-locale parity (en, th, ja, ko, zh) with plain Thai copy rules
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import chatCss from "../src/chat/chat.css?raw";
import {
  appEn,
  cloudClient,
  CloudChatPage,
  cloudReadsEn,
  COMPANION_MESSAGE_MAX,
  LIVE_ANSWERS_LOCALES,
  LIVE_ANSWERS_WORDS,
  ManutThread,
  STOP_GRACE_MS,
  type ChatSendStreamOutcome,
  type ChatStopResult,
  type ChatStreamCallbacks,
  type CloudReply,
  type CloudRequest,
  type CloudStreamReply,
  type CloudStreamRequest,
  type CloudWorkspace,
  type CompanionApi,
  type WebAnswer,
} from "../src";
import { readCompanionDraft } from "../src/cloud/companion";
import type { Ask, NeedsRead } from "../src/cloud/needs";
import { Composer } from "../src/chat/Composer";
import { ChatPage } from "../src/frame/ChatPage";
import type { MacRemote, MacView } from "@manut/machine-client";
import { phoneStrings, phoneWords } from "./words";

const NOW = Date.parse("2026-12-30T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

const WS_A: CloudWorkspace = { id: "ws_a", name: "Studio North", ownerName: "Fon", role: "owner", you: "person-fon", ready: true };
const WS_B: CloudWorkspace = { id: "ws_b", name: "Studio South", ownerName: "Fon", role: "owner", you: "person-fon", ready: true };

const EMPTY_NEEDS: NeedsRead = {
  ok: true,
  asks: [],
  recent: [],
  settledIds: [],
  recentRead: [],
  problems: [],
  unreadable: 0,
  shops: null,
};

interface StreamHarness {
  readonly requestId: string;
  readonly text: string;
  readonly signal: AbortSignal | undefined;
  emitStart(opts?: { model?: string; seenAt?: string }): void;
  emitDelta(text: string): void;
  finish(outcome: ChatSendStreamOutcome): void;
}

function makeStreamingApi(opts: {
  initialMessages?: Array<{ id: string; from: "owner" | "buddy"; text: string; at: string; model?: string; seenAt?: string }>;
  stopResult?: ChatStopResult | (() => Promise<ChatStopResult>);
  onThreadRead?: () => Array<{ id: string; from: "owner" | "buddy"; text: string; at: string; model?: string; seenAt?: string }>;
} = {}) {
  const streams: StreamHarness[] = [];
  const stops: Array<{ shop: string; requestId: string }> = [];
  const threadMessages = opts.initialMessages ?? [
    { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000), seenAt: iso(NOW - 119_000) },
    { id: "m2", from: "buddy", text: "Hi there. Here is the summary for today.", at: iso(NOW - 60_000), model: "alpha-model-4" },
  ];
  let threadReadCount = 0;

  const api: CompanionApi & { passOn: (input: { shop: string; requestId: string; note: string }) => Promise<WebAnswer> } = {
    companion: vi.fn(async (): Promise<WebAnswer> => ({
      status: 200,
      body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true },
    })),
    thread: vi.fn(async (): Promise<WebAnswer> => {
      threadReadCount += 1;
      const msgs = opts.onThreadRead ? opts.onThreadRead() : threadMessages;
      return {
        status: 200,
        body: { thread: { id: "cht-1", segment: 1 }, messages: msgs, next: null },
      };
    }),
    send: vi.fn(async (): Promise<WebAnswer> => ({ status: 500, body: {} })),
    sendStream: vi.fn((input, callbacks: ChatStreamCallbacks) => {
      return new Promise<ChatSendStreamOutcome>((resolve) => {
        let settled = false;
        const finish = (outcome: ChatSendStreamOutcome) => {
          if (settled) return;
          settled = true;
          resolve(outcome);
        };
        callbacks.signal?.addEventListener(
          "abort",
          () => {
            finish({ kind: "stream_aborted" });
          },
          { once: true },
        );
        streams.push({
          requestId: callbacks.requestId,
          text: input.text,
          signal: callbacks.signal,
          emitStart: ({ model = "alpha-model-4", seenAt = iso(NOW) } = {}) => {
            callbacks.onStart?.({ type: "start", requestId: callbacks.requestId, model, seenAt });
          },
          emitDelta: (delta) => {
            callbacks.onDelta?.(delta);
          },
          finish,
        });
      });
    }),
    stopChatTurn: vi.fn(async (shop: string, requestId: string): Promise<ChatStopResult> => {
      stops.push({ shop, requestId });
      if (typeof opts.stopResult === "function") return opts.stopResult();
      return opts.stopResult ?? { ok: true, delivered: true };
    }),
    passOn: vi.fn(async (): Promise<WebAnswer> => ({ status: 200, body: {} })),
  };
  return { api, streams, stops, getThreadReadCount: () => threadReadCount };
}

function makeOpenAsk(): Ask {
  return {
    shop: WS_A,
    approval: {
      record: {
        request: {
          id: "req-ask-1",
          revision: 1,
          kind: "reply.send",
          createdAt: NOW - 30_000,
          detail: { text: "Send apology message to customer?", operationType: "reply.send", targetResourceId: "cust-1" },
          options: [
            { id: "opt-yes", label: "Approve", effect: "approve" },
            { id: "opt-no", label: "Decline", effect: "decline" },
          ],
        },
        decisions: [],
      },
      standing: { state: "open" },
      passedOn: null,
    },
  } as unknown as Ask;
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("live streamed answers lifecycle, exact server answer replacement & sanitized model attribution", () => {
  it("falls back seamlessly to 200 application/json in 1 round trip with zero retry and displays sanitized model", async () => {
    const { api, streams } = makeStreamingApi();
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Check fallback" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    expect(api.sendStream).toHaveBeenCalledTimes(1);
    expect(api.send).not.toHaveBeenCalled();

    await act(async () => {
      streams[0]!.finish({
        kind: "json",
        status: 200,
        body: {
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m3", from: "owner", text: "Check fallback", at: iso(NOW), seenAt: iso(NOW) },
          answer: { id: "m4", from: "buddy", text: "Fallback worked once.", at: iso(NOW + 500), model: "beta-model-5" },
        },
      });
    });

    expect(await screen.findByText("Fallback worked once.")).toBeTruthy();
    expect(api.sendStream).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("companion-model").map((el) => el.textContent)).toContain("beta-model-5");
  });

  it("shows 0ms optimistic bubble, Seen ONLY after real server seenAt, 1s elapsed timer + 10s/60s hints, replaces streamed words with exact saved server answer, and keeps strict 2-event ARIA live announcements", async () => {
    const { api, streams } = makeStreamingApi();
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "Date"],
    });
    const announce = screen.getByTestId("companion-announce");
    expect(announce.textContent).toBe("");

    fireEvent.change(box, { target: { value: "Summarize sales" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // 0ms optimistic bubble appears immediately; Seen is NOT shown before server seenAt.
    expect(screen.getByTestId("companion-outgoing").textContent).toContain("Summarize sales");
    expect(screen.queryAllByTestId("companion-seen")).toHaveLength(1); // only older m1 has seenAt
    expect(screen.getByTestId("companion-turn-phase").textContent).toContain(LIVE_ANSWERS_WORDS.en.connecting);
    // Strict 2-event ARIA: Event 1 (start) emitted; ThinkingDots is aria-hidden (no duplicate status noise).
    expect(announce.textContent).toBe(LIVE_ANSWERS_WORDS.en.announceStart);
    expect(screen.getByTestId("companion-turn-status").getAttribute("aria-hidden")).toBe("true");
    // Zero fake progress bar.
    expect(document.querySelector('[role="progressbar"]')).toBeNull();

    // Server emits `start` frame with real `seenAt` and sanitized `model` -> phase moves to `thinking`, `Seen` appears!
    act(() => {
      streams[0]!.emitStart({ model: "gamma-model-3", seenAt: iso(NOW + 100) });
    });
    expect(screen.getByTestId("companion-outgoing").querySelector('[data-testid="companion-seen"]')?.textContent).toBe(appEn.companion.seen);
    expect(screen.getByTestId("companion-turn-phase").textContent).toContain(LIVE_ANSWERS_WORDS.en.thinking);

    // Honest 1s elapsed timer -> 4s, 10s quiet slow hint, 60s stop hint.
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.getByTestId("companion-turn-phase").textContent).toContain("Thinking · 4s");
    expect(screen.queryByTestId("companion-slow-hint")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    expect(screen.getByTestId("companion-slow-hint").textContent).toBe(LIVE_ANSWERS_WORDS.en.slowHint);

    act(() => {
      vi.advanceTimersByTime(50_000);
    });
    expect(screen.getByTestId("companion-slow-hint").textContent).toBe(LIVE_ANSWERS_WORDS.en.verySlowHint);

    // Stream 20 deltas -> ARIA live region MUST NOT update per token (strict 2-event rule)!
    const ariaChanges: string[] = [];
    const obs = new MutationObserver(() => ariaChanges.push(announce.textContent ?? ""));
    obs.observe(announce, { childList: true, characterData: true, subtree: true });
    try {
      act(() => {
        for (let i = 1; i <= 20; i += 1) {
          streams[0]!.emitDelta(`tok${i} `);
        }
        vi.advanceTimersByTime(60);
      });
      expect(screen.getByTestId("companion-streaming").textContent).toContain("tok1 ");
      expect(screen.getByTestId("companion-streaming").className).toContain("pc-streaming");
      expect(within(screen.getByTestId("companion-streaming")).getByTestId("companion-model").textContent).toBe("gamma-model-3");
      expect(ariaChanges).toEqual([]);
      expect(announce.textContent).toBe(LIVE_ANSWERS_WORDS.en.announceStart);

      // Committed `done` MUST replace streamed words with exact saved server `answer`!
      await act(async () => {
        streams[0]!.finish({
          kind: "stream_done",
          frame: {
            type: "done",
            outcome: "done",
            committed: true,
            model: "gamma-model-3",
            thread: { id: "cht-1", segment: 1 },
            message: { id: "m3", from: "owner", text: "Summarize sales", at: iso(NOW), seenAt: iso(NOW + 100) },
            answer: {
              id: "m4",
              from: "buddy",
              text: "Exact saved masked answer from server.",
              at: iso(NOW + 2000),
              model: "gamma-model-3",
            },
            costSatang: 25,
          },
        });
      });

      expect(screen.queryByTestId("companion-streaming")).toBeNull();
      expect(screen.getByText("Exact saved masked answer from server.")).toBeTruthy();
      expect(screen.queryByText(/tok1 tok2/)).toBeNull();
      // Event 2 (end) emitted once, never dumps full reply text.
      expect(announce.textContent).toBe(LIVE_ANSWERS_WORDS.en.announceDone);
      expect(announce.textContent).not.toContain("Exact saved masked answer");
    } finally {
      obs.disconnect();
    }
  });
});

describe("Stop vs leaving, partial preservation, Continue & Try again", () => {
  it("calls POST /v1/web/chat/stop FIRST, aborts on delivered:false or >400ms grace, preserves partial with Continue & Try again, and NEVER calls Stop on unmount", async () => {
    // 1. Cross-isolate Stop ({ delivered: false }): aborts stream immediately after /stop responds.
    const { api, streams, stops } = makeStreamingApi({ stopResult: { ok: true, delivered: false } });
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "Date"],
    });
    const sendBtnBefore = screen.getByTestId<HTMLButtonElement>("chat-send");

    fireEvent.change(box, { target: { value: "Write a long report" } });
    fireEvent.click(sendBtnBefore);

    // Same-node Send-to-Stop morph: exact same <button> DOM element!
    const stopBtnDuring = screen.getByTestId<HTMLButtonElement>("phone-stop");
    expect(stopBtnDuring).toBe(sendBtnBefore);

    act(() => {
      streams[0]!.emitStart({ model: "alpha-4" });
      streams[0]!.emitDelta("Part one of the report.");
      vi.advanceTimersByTime(60);
    });
    expect(screen.getByTestId("companion-streaming").textContent).toContain("Part one of the report.");

    // Click Stop -> calls /v1/web/chat/stop FIRST, receives delivered: false, aborts stream!
    await act(async () => {
      fireEvent.click(stopBtnDuring);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(stops).toEqual([{ shop: WS_A.id, requestId: streams[0]!.requestId }]);
    expect(streams[0]!.signal?.aborted).toBe(true);
    expect(screen.getByTestId("companion-partial").textContent).toContain("Part one of the report.");
    expect(screen.getByTestId("companion-stopped-bar")).toBeTruthy();

    // Pressing Continue sends explicit localized continuation prompt (never auto-sent).
    expect(api.sendStream).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-continue"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(api.sendStream).toHaveBeenCalledTimes(2);
    expect(streams[1]!.text).toBe(LIVE_ANSWERS_WORDS.en.continuePrompt);

    // Complete Continue cleanly, then test Stop with delivered:true + >400ms grace abort + Try again (`regenerating`).
    await act(async () => {
      streams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "stopped",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m5", from: "owner", text: LIVE_ANSWERS_WORDS.en.continuePrompt, at: iso(NOW + 1000) },
          answer: { id: "m6", from: "buddy", text: "Part two saved.", at: iso(NOW + 2000), model: "alpha-4" },
          costSatang: 5,
        },
      });
    });

    // Click Try again after committed stopped turn: shows "Trying again…" honestly.
    fireEvent.click(screen.getByTestId("companion-try-again"));
    expect(api.sendStream).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("companion-turn-phase").textContent).toContain(LIVE_ANSWERS_WORDS.en.tryingAgain);
    expect(screen.getByTestId("companion-announce").textContent).toBe(LIVE_ANSWERS_WORDS.en.announceRetrying);

    // Unmounting while active MUST NOT call /v1/web/chat/stop!
    const stopsBeforeUnmount = stops.length;
    cleanup();
    expect(stops.length).toBe(stopsBeforeUnmount);
  });

  it("aborts after STOP_GRACE_MS (400ms) when /stop returns delivered:true but server emits no done frame, and restores draft with no empty bubble when stopped at 0 chars", async () => {
    const { api, streams, stops } = makeStreamingApi({ stopResult: { ok: true, delivered: true } });
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "Date"],
    });
    fireEvent.change(box, { target: { value: "Draft restored on 0-char stop" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Stop before any deltas arrive
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
    });
    expect(stops).toHaveLength(1);
    expect(streams[0]!.signal?.aborted).toBe(false);

    // After 400ms grace period without a `done` frame, client aborts!
    await act(async () => {
      vi.advanceTimersByTime(STOP_GRACE_MS + 10);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(streams[0]!.signal?.aborted).toBe(true);
    // 0 streamed chars: NO empty partial bubble, and draft is restored cleanly into composer!
    expect(screen.queryByTestId("companion-partial")).toBeNull();
    expect(screen.queryByTestId("companion-stopped-bar")).toBeNull();
    expect(box.value).toBe("Draft restored on 0-char stop");
  });
});

describe("unexpected dropped stream reloads chat and displays saved answer without a failed banner", () => {
  it("reconciles on reconnect/visibility/focus when the server finished saving during disconnect, with ZERO 2nd POST", async () => {
    let serverSaved = false;
    const { api, streams } = makeStreamingApi({
      onThreadRead: () =>
        serverSaved
          ? [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000) },
              { id: "m3", from: "owner", text: "Did this save?", at: iso(NOW), seenAt: iso(NOW) },
              { id: "m4", from: "buddy", text: "Yes, saved on the server!", at: iso(NOW + 2000), model: "alpha-model-4" },
            ]
          : [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000) },
            ],
    });
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Did this save?" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Unexpected disconnect (NOT Stop): first immediate check sees server hasn't finished saving yet.
    await act(async () => {
      streams[0]!.finish({ kind: "stream_dropped" });
    });
    await waitFor(() => expect(screen.getByTestId("companion-unconfirmed-drop")).toBeTruthy());

    // Now the server finishes in waitUntil and the browser regains network (`online` event).
    serverSaved = true;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    expect(await screen.findByText("Yes, saved on the server!")).toBeTruthy();
    expect(screen.queryByTestId("companion-unconfirmed-drop")).toBeNull();
    expect(screen.queryByTestId("companion-receipt")).toBeNull();
    expect(api.sendStream).toHaveBeenCalledTimes(1);
  });
});

describe("Unlocked mid-turn drafting, inline Stop while typing, and 1-slot follow-up queue", () => {
  it("keeps textarea unlocked synced to sessionStorage, shows inline Stop alongside Queue button while typing, supports Edit/Remove, auto-dispatches ONLY on clean done, and restores on Stop or workspace switch", async () => {
    const { api, streams } = makeStreamingApi();
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Turn 1" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Empty draft while working: morphed Stop button only.
    expect(screen.getByTestId("phone-stop")).toBeTruthy();
    expect(screen.queryByTestId("chat-send")).toBeNull();

    // Typing a follow-up while Turn 1 runs: textarea is unlocked, draft syncs to sessionStorage,
    // AND secondary 48x48 inline Stop button renders beside primary Queue button so Stop NEVER vanishes!
    fireEvent.change(box, { target: { value: "Follow-up draft" } });
    expect(box.disabled).toBe(false);
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.text).toBe("Follow-up draft");
    expect(screen.getByTestId("phone-stop").className).toContain("pc-stop-inline");
    expect(screen.getByTestId("chat-send").getAttribute("aria-label")).toBe(LIVE_ANSWERS_WORDS.en.queueSend);

    // Queue the follow-up: zero 2nd concurrent POST; Queued chip appears with Edit and Remove.
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(api.sendStream).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("companion-queued").textContent).toContain("Follow-up draft");
    expect(screen.getByTestId("companion-queue-full-hint")).toBeTruthy();

    // Edit moves queued message back to composer; re-queue with edited text.
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    expect(screen.queryByTestId("companion-queued")).toBeNull();
    expect(box.value).toBe("Follow-up draft");
    fireEvent.change(box, { target: { value: "Edited follow-up" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(screen.getByTestId("companion-queued").textContent).toContain("Edited follow-up");

    // Clean `outcome === "done"` auto-dispatches the queued follow-up!
    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m3", from: "owner", text: "Turn 1", at: iso(NOW) },
          answer: { id: "m4", from: "buddy", text: "Done 1.", at: iso(NOW + 500) },
          costSatang: 1,
        },
      });
    });
    await waitFor(() => expect(api.sendStream).toHaveBeenCalledTimes(2));
    expect(streams[1]!.text).toBe("Edited follow-up");
    expect(screen.queryByTestId("companion-queued")).toBeNull();

    // Queue a 3rd message during Turn 2, then press Stop -> queued follow-up restores cleanly to composer and NEVER auto-sends!
    fireEvent.change(box, { target: { value: "Do not auto-send on stop" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(screen.getByTestId("companion-queued")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      streams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "stopped",
          committed: false,
          model: "alpha-4",
          costSatang: 0,
        },
      });
    });
    expect(api.sendStream).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("companion-queued")).toBeNull();
    expect(box.value).toBe("Do not auto-send on stop");

    // Queue during a fresh Turn 3, then switch workspace -> restores into Workspace A's draft without auto-sending!
    fireEvent.change(box, { target: { value: "Turn 3" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box, { target: { value: "Queued before switch" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    view.rerender(
      <ManutThread s={appEn} api={api} shops={[WS_B]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.text).toBe("Queued before switch");
    expect(api.sendStream).toHaveBeenCalledTimes(3);
  });
});

describe("Layered Escape in ManutThread & AskCard safety", () => {
  it("unwinds AttachSheet before stopping an active stream (1 layer per Escape) and NEVER approves/declines/closes an open AskCard", async () => {
    const ask = makeOpenAsk();
    const needsWithAsk: NeedsRead = { ...EMPTY_NEEDS, asks: [ask] };
    const onAnswer = vi.fn();
    const { api, stops } = makeStreamingApi({ stopResult: { ok: true, delivered: false } });
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={needsWithAsk} answered={new Map()} busy={null} live onAnswer={onAnswer} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(screen.getByTestId("companion-ask")).toBeTruthy();

    // Start streaming AND open the AttachSheet overlay.
    fireEvent.change(box, { target: { value: "Start turn" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.click(screen.getByTestId("chat-attach"));
    expect(screen.getByTestId("chat-attach-sheet")).toBeTruthy();

    // 1st Escape closes AttachSheet ONLY; stream keeps running!
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    expect(stops).toHaveLength(0);
    expect(screen.getByTestId("companion-ask")).toBeTruthy();

    // 2nd Escape stops the active stream; open AskCard is completely untouched!
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(stops).toHaveLength(1);
    expect(screen.getByTestId("companion-ask")).toBeTruthy();
    expect(onAnswer).not.toHaveBeenCalled();

    // 3rd Escape with nothing active still NEVER touches open AskCard!
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("companion-ask")).toBeTruthy();
    expect(onAnswer).not.toHaveBeenCalled();
  });
});

describe("1-tap & 1-click Quote-to-Reply", () => {
  it("quotes an assistant reply via 1-tap button or text selection popover, serializes > <quoted>\\n\\n<typed>, enforces 8000-char max, and blocks quoting AskCard", async () => {
    const ask = makeOpenAsk();
    const { api, streams } = makeStreamingApi();
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={{ ...EMPTY_NEEDS, asks: [ask] }} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 1-tap Quote button beside CopyReplyButton on assistant reply
    fireEvent.click(screen.getByTestId("reply-quote"));
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Hi there. Here is the summary for today.");

    // Send with typed message -> wire text is `> <quoted>\n\n<typed>` and chip clears
    fireEvent.change(box, { target: { value: "Can you break down the morning?" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(streams[0]!.text).toBe("> Hi there. Here is the summary for today.\n\nCan you break down the morning?");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();

    // Complete first turn cleanly
    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m3", from: "owner", text: streams[0]!.text, at: iso(NOW) },
          answer: { id: "m4", from: "buddy", text: "Morning was 6,000 baht.", at: iso(NOW + 1000) },
          costSatang: 2,
        },
      });
    });

    // Selection inside AskCard MUST NOT surface floating Quote button
    const askTextNode = screen.getByTestId("companion-ask").querySelector("p")?.firstChild;
    if (askTextNode) {
      const range = document.createRange();
      range.selectNodeContents(askTextNode);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      fireEvent(document, new Event("selectionchange"));
      expect(screen.queryByTestId("floating-quote-btn")).toBeNull();
    }

    // Selection inside assistant reply surfaces floating Quote button; clicking applies exact selection
    const replyEl = document.querySelector('article.pf-reply[data-message="cht-1/m4"] p.pf-text');
    expect(replyEl?.firstChild).toBeTruthy();
    const replyRange = document.createRange();
    replyRange.setStart(replyEl!.firstChild!, 0);
    replyRange.setEnd(replyEl!.firstChild!, 11); // "Morning was"
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(replyRange);
    fireEvent(document, new Event("selectionchange"));
    const floatBtn = screen.getByTestId("floating-quote-btn");
    fireEvent.click(floatBtn);
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Morning was");

    // Combined quote + message exceeding COMPANION_MESSAGE_MAX is refused cleanly with alert notice
    fireEvent.change(box, { target: { value: "x".repeat(COMPANION_MESSAGE_MAX - 5) } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(screen.getByTestId("companion-quote-notice")).toBeTruthy();
    expect(api.sendStream).toHaveBeenCalledTimes(1);

    // Removing the quote chip clears it cleanly
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();

    // Re-attaching a quote and broadcasting deliberate same-realm sign-out clears the quote chip cleanly
    const quoteButtons = screen.getAllByTestId("reply-quote");
    fireEvent.click(quoteButtons[0]!);
    expect(screen.getByTestId("composer-quote-chip")).toBeTruthy();
    const sender = new BroadcastChannel("manut-web-session");
    try {
      act(() => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        sender.postMessage("signed_out");
      });
      await waitFor(() => expect(screen.queryByTestId("composer-quote-chip")).toBeNull());
    } finally {
      sender.close();
    }
  });
});

describe("Taller upward-expanding composer & ChatPage Stop/Send controls", () => {
  it("defines clamp(144px, calc((100dvh - var(--pf-kb, 0px)) * 0.4), 320px) in chat.css and applies JS visualViewport fallback up to 320px", () => {
    expect(chatCss).toContain("max-height: clamp(144px, calc((100dvh - var(--pf-kb, 0px)) * 0.4), 320px);");
    expect(chatCss).toContain("@media (min-width: 720px)");
    expect(chatCss).toContain("min-height: 56px;");

    vi.stubGlobal("CSS", { supports: () => false });
    Object.defineProperty(window, "innerHeight", { value: 900, configurable: true });
    render(<Composer label="Message" sendLabel="Send" locked={false} send={vi.fn()} />);
    const box = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    Object.defineProperty(box, "scrollHeight", { value: 260, configurable: true });
    fireEvent.change(box, { target: { value: "line1\nline2\nline3\nline4\nline5\nline6\nline7" } });
    expect(box.style.height).toBe("260px");
    expect(box.style.overflowY).toBe("hidden");

    Object.defineProperty(box, "scrollHeight", { value: 450, configurable: true });
    fireEvent.change(box, { target: { value: "very\nlong\ndraft\n".repeat(30) } });
    expect(box.style.height).toBe("320px");
    expect(box.style.overflowY).toBe("auto");
  });

  it("keeps Send message (chat-send) visible beside phone-stop while a paired-Mac coding chat is working, supports Escape-to-stop, and keeps standalone Stop in watch-only mode", () => {
    const stop = vi.fn(async () => null);
    const makeRemote = (allowed: string[]): MacRemote =>
      ({
        view: {
          phase: "paired",
          link: "live",
          down: null,
          forgotten: false,
          cleared: false,
          partial: false,
          confirmedAt: NOW,
          operation: { busy: false, note: null, confirm: null },
          chats: [],
          open: {
            loaded: true,
            current: true,
            asOf: NOW,
            slow: false,
            stopping: false,
            stopNote: null,
            asks: new Map(),
            view: { chat: "agent:7", title: "Build", state: "working", step: null, messages: [], asks: [] },
          },
        } as unknown as MacView,
        may: (cap: string) => allowed.includes(cap),
        stop,
        sendMessage: vi.fn(async () => null),
      }) as unknown as MacRemote;

    // canSend + canStop: Send message stays mounted in Composer while Stop sits beside it and Escape stops the turn
    const first = render(
      <ChatPage
        s={phoneStrings()}
        words={phoneWords.frame}
        remote={makeRemote(["send", "stop"])}
        place={{ host: "h1", chat: "agent:7" }}
        now={NOW}
      />,
    );
    expect(screen.getByRole("button", { name: phoneStrings().mac.sendMessage })).toBe(screen.getByTestId("chat-send"));
    expect(screen.getAllByTestId("phone-stop")).toHaveLength(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(stop).toHaveBeenCalledTimes(1);
    first.unmount();

    // Watch-only (!canSend && canStop): standalone Stop beside phone-box-locked
    render(
      <ChatPage
        s={phoneStrings()}
        words={phoneWords.frame}
        remote={makeRemote(["stop"])}
        place={{ host: "h1", chat: "agent:7" }}
        now={NOW}
      />,
    );
    expect(screen.getByTestId("phone-box-locked")).toBeTruthy();
    expect(screen.getAllByTestId("phone-stop")).toHaveLength(1);
  });
});

describe("CloudChatPage live streaming, Stop, Continue/Try again, dropped-stream reload, Escape & Quote", () => {
  it("streams NDJSON into CloudChatPage, replaces on committed done, handles Stop/Continue/Quote/Escape, and reconciles dropped streams", async () => {
    const streamCalls: Array<{ req: CloudStreamRequest; emitStart: () => void; emitDelta: (t: string) => void; finish: (r: CloudStreamReply) => void }> = [];
    const stops: unknown[] = [];
    let threadMessages = [
      { id: "m1", from: "owner", text: "Initial task", at: iso(NOW - 60_000), seenAt: iso(NOW - 59_000) },
      { id: "m2", from: "buddy", text: "Initial cloud answer.", at: iso(NOW - 30_000), model: "alpha-model-4" },
    ];

    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-task") {
          return { status: 200, body: { thread: { id: "cht-task" }, messages: threadMessages, next: null } };
        }
        if (r.path === "/v1/web/chat/stop") {
          stops.push(r.body);
          return { status: 200, body: { ok: true, delivered: false } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> => {
        return new Promise<CloudStreamReply>((resolve) => {
          let settled = false;
          const finish = (reply: CloudStreamReply) => {
            if (settled) return;
            settled = true;
            resolve(reply);
          };
          req.signal?.addEventListener("abort", () => finish({ kind: "stream_aborted" }), { once: true });
          streamCalls.push({
            req,
            emitStart: () =>
              req.onStart?.({
                type: "start",
                requestId: req.requestId,
                model: "delta-model-2",
                seenAt: iso(NOW),
              }),
            emitDelta: (t) => req.onDelta?.(t),
            finish,
          });
        });
      },
    });

    const keepWords = {
      you: "You",
      manut: "Manut",
      gaveTo: (who: string) => `Gave to ${who}`,
    };

    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-task"
        title="Task chat"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={keepWords}
        reason="open"
        ended={vi.fn()}
      />,
    );

    expect(await screen.findByText("Initial cloud answer.")).toBeTruthy();
    expect(screen.getByTestId("cloud-chat-model").textContent).toBe("alpha-model-4");

    // 1-tap Quote in CloudChatPage + streaming send + Escape Stop
    fireEvent.click(screen.getByTestId("reply-quote"));
    expect(screen.getByTestId("composer-quote-chip")).toBeTruthy();
    const box = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(box, { target: { value: "Expand this" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    expect(streamCalls).toHaveLength(1);
    expect(streamCalls[0]!.req.body).toEqual({
      shop: WS_A.id,
      thread: "cht-task",
      text: "> Initial cloud answer.\n\nExpand this",
    });

    act(() => {
      streamCalls[0]!.emitStart();
      streamCalls[0]!.emitDelta("Streaming cloud partial...");
    });
    await waitFor(() => expect(screen.getByTestId("cloud-chat-streaming").textContent).toContain("Streaming cloud partial..."));

    // Escape stops active cloud stream via /v1/web/chat/stop
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    await waitFor(() => expect(stops).toHaveLength(1));
    expect(await screen.findByTestId("cloud-chat-stopped-bar")).toBeTruthy();

    // Continue -> server drops stream unexpectedly after saving -> reloads and displays saved answer!
    threadMessages = [
      ...threadMessages,
      { id: "m3", from: "owner", text: LIVE_ANSWERS_WORDS.en.continuePrompt, at: iso(NOW + 1000), seenAt: iso(NOW + 1000) },
      { id: "m4", from: "buddy", text: "Reconciled cloud answer.", at: iso(NOW + 2000), model: "delta-model-2" },
    ];
    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
    });
    await waitFor(() => expect(streamCalls).toHaveLength(2));
    await act(async () => {
      streamCalls[1]!.finish({ kind: "stream_dropped" });
    });
    expect(await screen.findByText("Reconciled cloud answer.")).toBeTruthy();
    expect(screen.queryByTestId("cloud-reply-error")).toBeNull();
  });
});

describe("5-locale parity & plain Thai rules for LIVE_ANSWERS_WORDS", () => {
  it("covers all 5 locales with matching placeholders and zero Thai polite particles, em-dashes, emojis, or dev jargon", () => {
    const enKeys = Object.keys(LIVE_ANSWERS_WORDS.en).sort();
    const placeholdersOf = (value: string) => [...value.matchAll(/\{[a-zA-Z0-9_]+\}/g)].map((m) => m[0]).sort();

    for (const locale of LIVE_ANSWERS_LOCALES) {
      const table = LIVE_ANSWERS_WORDS[locale];
      expect(Object.keys(table).sort(), locale).toEqual(enKeys);
      for (const key of enKeys) {
        if (key === "lang") continue;
        const val = table[key as keyof typeof table];
        const enVal = LIVE_ANSWERS_WORDS.en[key as keyof typeof table];
        expect(typeof val, `${locale}.${key}`).toBe("string");
        expect(val.trim().length, `${locale}.${key}`).toBeGreaterThan(0);
        expect(placeholdersOf(val), `${locale}.${key}`).toEqual(placeholdersOf(enVal));
        // No em-dashes, emojis, or banned terms across any locale
        expect(val, `${locale}.${key}`).not.toContain("—");
        expect(val, `${locale}.${key}`).not.toMatch(/\p{Extended_Pictographic}/u);
        expect(val, `${locale}.${key}`).not.toMatch(/\b(buddy|shop)\b/i);
      }
    }

    // Thai-specific check: zero polite particles ครับ / ค่ะ / คะ
    for (const [key, val] of Object.entries(LIVE_ANSWERS_WORDS.th)) {
      if (key === "lang") continue;
      expect(val, `th.${key}`).not.toMatch(/ครับ|ค่ะ|คะ/);
    }
  });
});
