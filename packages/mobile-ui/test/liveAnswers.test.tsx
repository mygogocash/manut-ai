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
import { maskSecrets } from "@manut/mask-secrets";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import chatCss from "../src/chat/chat.css?raw";
import {
  appEn,
  cloudClient,
  CloudChatPage,
  cloudReadsEn,
  companionApi,
  COMPANION_MESSAGE_MAX,
  LIVE_ANSWERS_LOCALES,
  LIVE_ANSWERS_WORDS,
  ManutThread,
  MobileHostProvider,
  replyToTaskStream,
  STOP_GRACE_MS,
  stopReasonNoteFor,
  useEscape,
  type ChatSendStreamOutcome,
  type ChatStopResult,
  type ChatStreamCallbacks,
  type CloudReply,
  type CloudRequest,
  type CloudStreamReply,
  type CloudStreamRequest,
  type CloudWorkspace,
  type CompanionApi,
  type MobileHost,
  type WebAnswer,
} from "../src";
import { CharacterSheet } from "../src/characters";
import {
  COMPANION_SIGN_OUT_EVENT,
  hasSavedUnconfirmedSend,
  openCompanion,
  purgeOtherPersonCompanionDrafts,
  readCompanionDraft,
  sendToCompanionStream,
  writeCompanionDraft,
} from "../src/cloud/companion";
import type { Ask, NeedsRead } from "../src/cloud/needs";
import { Composer } from "../src/chat/Composer";
import { ChatPage } from "../src/frame/ChatPage";
import { PhoneFrame } from "../src/frame";
import { createMemoryPrefsStore } from "../src/prefsSchema";
import { memoryVault, systemTimers, type MacBackend, type MacRemote, type MacView } from "@manut/machine-client";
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
  readonly file: { name: string; text: string } | undefined;
  readonly signal: AbortSignal | undefined;
  emitStart(opts?: { requestId?: string; model?: string; seenAt?: string }): void;
  emitDelta(text: string): void;
  finish(outcome: ChatSendStreamOutcome): void;
}

type TestMessage = {
  id: string;
  from: "owner" | "buddy";
  text: string;
  at: string;
  model?: string;
  seenAt?: string;
  stopReason?: string;
};

function makeStreamingApi(opts: {
  initialMessages?: TestMessage[];
  stopResult?: ChatStopResult | (() => Promise<ChatStopResult>);
  onThreadRead?: () => TestMessage[] | Promise<WebAnswer>;
  onCompanionRead?: () => Promise<WebAnswer>;
} = {}) {
  const streams: StreamHarness[] = [];
  const stops: Array<{ shop: string; requestId: string }> = [];
  const threadMessages: TestMessage[] = opts.initialMessages ?? [
    { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000), seenAt: iso(NOW - 119_000) },
    { id: "m2", from: "buddy", text: "Hi there. Here is the summary for today.", at: iso(NOW - 60_000), model: "alpha-model-4" },
  ];
  let threadReadCount = 0;

  const api: CompanionApi & { passOn: (input: { shop: string; requestId: string; note: string }) => Promise<WebAnswer> } = {
    companion: vi.fn(async (): Promise<WebAnswer> => {
      if (opts.onCompanionRead) return opts.onCompanionRead();
      return {
        status: 200,
        body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true },
      };
    }),
    thread: vi.fn(async (): Promise<WebAnswer> => {
      threadReadCount += 1;
      if (opts.onThreadRead) {
        const res = opts.onThreadRead();
        if (res instanceof Promise) return res;
        return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: res, next: null } };
      }
      return {
        status: 200,
        body: { thread: { id: "cht-1", segment: 1 }, messages: threadMessages, next: null },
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
          file: input.file,
          signal: callbacks.signal,
          emitStart: ({ requestId = callbacks.requestId, model = "alpha-model-4", seenAt = iso(NOW) } = {}) => {
            callbacks.onStart?.({ type: "start", requestId, model, seenAt });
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
    let savedStoppedExchange = false;
    const { api, streams, stops } = makeStreamingApi({
      stopResult: { ok: true, delivered: false },
      onThreadRead: () =>
        savedStoppedExchange
          ? [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000), seenAt: iso(NOW - 119_000) },
              { id: "m2", from: "buddy", text: "Hi there. Here is the summary for today.", at: iso(NOW - 60_000), model: "alpha-model-4" },
              { id: "m3", from: "owner", text: "Write a long report", at: iso(NOW), seenAt: iso(NOW) },
              { id: "m4", from: "buddy", text: "Part one of the report.", at: iso(NOW + 100), stopReason: "stopped" },
            ]
          : [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000), seenAt: iso(NOW - 119_000) },
              { id: "m2", from: "buddy", text: "Hi there. Here is the summary for today.", at: iso(NOW - 60_000), model: "alpha-model-4" },
            ],
    });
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

    // Pressing Continue confirms the stopped exchange in server history, then sends explicit localized continuation prompt (never auto-sent).
    savedStoppedExchange = true;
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

  it("aborts after STOP_GRACE_MS (400ms) when /stop returns delivered:true with no done frame, reconciles unknown 0-char abort (no blind draft restore), and restores draft only on confirmed uncommitted done", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    let serverSaved = false;
    const { api, streams, stops } = makeStreamingApi({
      stopResult: { ok: true, delivered: true },
      onThreadRead: () =>
        serverSaved
          ? [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000), seenAt: iso(NOW - 119_000) },
              { id: "m2", from: "buddy", text: "Hi there. Here is the summary for today.", at: iso(NOW - 60_000), model: "alpha-model-4" },
              { id: "m3", from: "owner", text: "Stopped before first delta", at: iso(NOW), seenAt: iso(NOW) },
              { id: "m4", from: "buddy", text: "Server saved masked stop output.", at: iso(NOW + 500), stopReason: "stopped" },
            ]
          : [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000), seenAt: iso(NOW - 119_000) },
              { id: "m2", from: "buddy", text: "Hi there. Here is the summary for today.", at: iso(NOW - 60_000), model: "alpha-model-4" },
            ],
    });
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "Date"],
    });
    fireEvent.change(box, { target: { value: "Stopped before first delta" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Stop before any deltas arrive
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
    });
    expect(stops).toHaveLength(1);
    expect(streams[0]!.signal?.aborted).toBe(false);

    // After 400ms grace period without a `done` frame, client aborts -> outcome is UNKNOWN, so NO blind draft restore!
    await act(async () => {
      vi.advanceTimersByTime(STOP_GRACE_MS + 10);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(streams[0]!.signal?.aborted).toBe(true);
    expect(box.value).toBe("");
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Stopped before first delta" },
    });
    expect(screen.getByTestId("companion-outgoing").textContent).toContain("Stopped before first delta");
    expect(screen.queryByTestId("companion-partial")).toBeNull();
    expect(screen.queryByTestId("companion-stopped-bar")).toBeNull();

    // Server actually committed the masked stop output -> online reconcile clears unconfirmed row cleanly with ZERO 2nd POST!
    serverSaved = true;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("Server saved masked stop output.")).toBeTruthy();
    expect(screen.queryByTestId("companion-outgoing")).toBeNull();
    expect(readCompanionDraft(scope)).toBeNull();
    expect(api.sendStream).toHaveBeenCalledTimes(1);

    // Contrast: server-confirmed uncommitted Stop (`done`, `outcome: "stopped"`, `committed: false`, NO `error`) DOES restore cleanly into composer!
    fireEvent.change(box, { target: { value: "Draft restored on confirmed 0-char stop" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      streams[1]!.finish({
        kind: "stream_done",
        frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 },
      });
      await Promise.resolve();
    });
    expect(screen.queryByTestId("companion-partial")).toBeNull();
    expect(screen.queryByTestId("companion-stopped-bar")).toBeNull();
    expect(box.value).toBe("Draft restored on confirmed 0-char stop");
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
    // Both the uncommitted stopped follow-up ("Edited follow-up") and the queued message survive in chronological order!
    expect(box.value).toBe("Edited follow-up\n\nDo not auto-send on stop");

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
    expect(askTextNode).toBeTruthy();
    const range = document.createRange();
    range.selectNodeContents(askTextNode!);
    const sel0 = window.getSelection();
    sel0?.removeAllRanges();
    sel0?.addRange(range);
    fireEvent(document, new Event("selectionchange"));
    expect(screen.queryByTestId("floating-quote-btn")).toBeNull();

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

    // Continue -> confirms stopped exchange in history, sends continuePrompt, then server drops stream unexpectedly after saving -> reloads and displays saved answer!
    threadMessages = [
      ...threadMessages,
      { id: "m2b", from: "owner", text: "> Initial cloud answer.\n\nExpand this", at: iso(NOW + 500), seenAt: iso(NOW + 500) },
      { id: "m2c", from: "buddy", text: "Streaming cloud partial...", at: iso(NOW + 600), model: "delta-model-2" },
    ];
    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
    });
    await waitFor(() => expect(streamCalls).toHaveLength(2));
    threadMessages = [
      ...threadMessages,
      { id: "m3", from: "owner", text: LIVE_ANSWERS_WORDS.en.continuePrompt, at: iso(NOW + 1000), seenAt: iso(NOW + 1000) },
      { id: "m4", from: "buddy", text: "Reconciled cloud answer.", at: iso(NOW + 2000), model: "delta-model-2" },
    ];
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
    expect(LIVE_ANSWERS_WORDS.en.continueOffline).toBe("No connection. Check your connection and try Continue again.");
    expect(LIVE_ANSWERS_WORDS.th.continueOffline).toBe("ไม่มีการเชื่อมต่อ เช็กอินเทอร์เน็ตแล้วลองกดทำต่ออีกครั้ง");
    expect(LIVE_ANSWERS_WORDS.ja.quotedPrefix).toBe("引用：");
    expect(stopReasonNoteFor(LIVE_ANSWERS_WORDS.en, "stopped")).toBe(LIVE_ANSWERS_WORDS.en.stopped);
    expect(stopReasonNoteFor(LIVE_ANSWERS_WORDS.en, "stream_timeout")).toBe(LIVE_ANSWERS_WORDS.en.timedOut);
    expect(stopReasonNoteFor(LIVE_ANSWERS_WORDS.en, "cut")).toBe(LIVE_ANSWERS_WORDS.en.interrupted);
    expect(stopReasonNoteFor(LIVE_ANSWERS_WORDS.en, "stream_error")).toBe(LIVE_ANSWERS_WORDS.en.streamError);
    expect(stopReasonNoteFor(LIVE_ANSWERS_WORDS.en, "error")).toBe(LIVE_ANSWERS_WORDS.en.streamError);
    expect(stopReasonNoteFor(LIVE_ANSWERS_WORDS.en, "end_turn")).toBeNull();
  });
});

describe("Review-fix regressions: requestId continuity, sign-out & leave aborts, stopReason parity, CloudChatPage scroll-follow, Continue guards & polish", () => {
  it("reuses the exact same requestId across 401 session_ended reopen retry and syncs onStart requestId for Stop in ManutThread & CloudChatPage", async () => {
    const seenRequestIds: string[] = [];
    const reopen = vi.fn(async () => ({ ok: true }));
    let attempt = 0;
    const retryApi: CompanionApi = {
      companion: vi.fn(async () => ({ status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } })),
      thread: vi.fn(async () => ({ status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: [], next: null } })),
      send: vi.fn(async () => ({ status: 500, body: {} })),
      reopen,
      sendStream: vi.fn(async (_input, cb): Promise<ChatSendStreamOutcome> => {
        attempt += 1;
        seenRequestIds.push(cb.requestId);
        if (attempt === 1) {
          return { kind: "json", status: 401, body: { error: "session_ended" } };
        }
        return {
          kind: "stream_done",
          frame: {
            type: "done",
            outcome: "done",
            committed: true,
            model: "alpha-4",
            thread: { id: "cht-1", segment: 1 },
            message: { id: "m1", from: "owner", text: "Retry me", at: iso(NOW) },
            answer: { id: "m2", from: "buddy", text: "Reopened and saved.", at: iso(NOW + 100) },
            costSatang: 1,
          },
        };
      }),
    };
    const opened = await openCompanion(retryApi, WS_A.id);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    const sent = await sendToCompanionStream(retryApi, WS_A.id, "Retry me", opened.value, { requestId: "req_reopen_same_id_1234" });
    expect(sent.ok).toBe(true);
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(seenRequestIds).toEqual(["req_reopen_same_id_1234", "req_reopen_same_id_1234"]);

    // Aborting signal while api.reopen() is in flight bails out cleanly without firing a 2nd sendStream call.
    const abortCtrl = new AbortController();
    const abortSendStream = vi.fn(async (): Promise<ChatSendStreamOutcome> => ({ kind: "json", status: 401, body: { error: "session_ended" } }));
    const abortApi: CompanionApi = {
      ...retryApi,
      sendStream: abortSendStream,
      reopen: vi.fn(async () => {
        abortCtrl.abort();
      }),
    };
    const abortedAfterReopen = await sendToCompanionStream(abortApi, WS_A.id, "Abort on reopen", opened.value, {
      requestId: "req_abort_reopen_1234567",
      signal: abortCtrl.signal,
    });
    expect(abortedAfterReopen).toEqual({ ok: false, why: "offline", aborted: true });
    expect(abortSendStream).toHaveBeenCalledTimes(1);

    // ManutThread: server onStart supplies an authoritative requestId -> Stop posts that exact requestId.
    const { api, streams, stops } = makeStreamingApi({ stopResult: { ok: true, delivered: false } });
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Check server requestId" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    act(() => {
      streams[0]!.emitStart({ requestId: "srv_synced_req_12345678" });
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
    });
    expect(stops).toEqual([{ shop: WS_A.id, requestId: "srv_synced_req_12345678" }]);
    view.unmount();

    // CloudChatPage: server onStart supplies requestId -> Stop posts that exact requestId.
    const cloudStops: unknown[] = [];
    const cloudStreams: Array<{ req: CloudStreamRequest }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-sync") {
          return { status: 200, body: { thread: { id: "cht-sync" }, messages: [], next: null } };
        }
        if (r.path === "/v1/web/chat/stop") {
          cloudStops.push(r.body);
          return { status: 200, body: { ok: true, delivered: false } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          cloudStreams.push({ req });
        }),
    });
    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-sync"
        title="Sync chat"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Cloud sync id" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    act(() => {
      cloudStreams[0]!.req.onStart?.({ type: "start", requestId: "cloud_synced_req_98765432", model: "alpha-4", seenAt: iso(NOW) });
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
    });
    expect(cloudStops).toEqual([{ shop: WS_A.id, requestId: "cloud_synced_req_98765432" }]);
  });

  it("aborts active streams immediately on cross-tab signed_out without calling /stop and ignores late deltas/commits", async () => {
    const { api, streams, stops } = makeStreamingApi();
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Private payroll" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    act(() => {
      streams[0]!.emitStart({ model: "alpha-4" });
      streams[0]!.emitDelta("Confidential draft...");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("Confidential draft..."));

    // Deliberate cross-tab sign-out fires mid-stream.
    const sender = new BroadcastChannel("manut-web-session");
    try {
      act(() => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        sender.postMessage("signed_out");
      });
      await waitFor(() => expect(streams[0]!.signal?.aborted).toBe(true));
    } finally {
      sender.close();
    }

    // Zero /v1/web/chat/stop calls, activeTurn cleared immediately, and late deltas/commits never render.
    expect(stops).toHaveLength(0);
    expect(screen.queryByTestId("companion-streaming")).toBeNull();
    expect(screen.queryByTestId("companion-outgoing")).toBeNull();

    await act(async () => {
      streams[0]!.emitDelta("Late leaked token");
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m9", from: "owner", text: "Private payroll", at: iso(NOW) },
          answer: { id: "m10", from: "buddy", text: "Leaked committed answer", at: iso(NOW + 500) },
          costSatang: 1,
        },
      });
    });
    expect(screen.queryByText(/Late leaked token/)).toBeNull();
    expect(screen.queryByText(/Leaked committed answer/)).toBeNull();
  });

  it("aborts client AbortSignal on unmount and workspace/thread switch with 0 calls to /v1/web/chat/stop", async () => {
    // 1. ManutThread workspace switch and unmount
    const { api, streams, stops } = makeStreamingApi();
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const boxA = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(boxA, { target: { value: "Stream in A" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(streams[0]!.signal?.aborted).toBe(false);

    // Switch workspace WS_A -> WS_B aborts A's client reader without calling /stop
    view.rerender(
      <ManutThread s={appEn} api={api} shops={[WS_B]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    expect(streams[0]!.signal?.aborted).toBe(true);
    expect(stops).toHaveLength(0);

    const boxB = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(boxB, { target: { value: "Stream in B" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(streams[1]!.signal?.aborted).toBe(false);

    // Unmount aborts B's client reader without calling /stop
    view.unmount();
    expect(streams[1]!.signal?.aborted).toBe(true);
    expect(stops).toHaveLength(0);

    // 2. CloudChatPage thread switch and unmount
    const cloudStops: unknown[] = [];
    const cloudSignals: Array<AbortSignal | undefined> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path.startsWith("/v1/web/chat/threads/")) {
          const id = r.path.slice("/v1/web/chat/threads/".length);
          return { status: 200, body: { thread: { id }, messages: [], next: null } };
        }
        if (r.path === "/v1/web/chat/stop") {
          cloudStops.push(r.body);
          return { status: 200, body: { ok: true, delivered: true } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          cloudSignals.push(req.signal);
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
        }),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cloudView = render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-1"
        title="One"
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
    const cBox1 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox1, { target: { value: "Cloud 1" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    expect(cloudSignals[0]?.aborted).toBe(false);

    // Switch thread -> aborts first reader, 0 /stop calls
    cloudView.rerender(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-2"
        title="Two"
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
    expect(cloudSignals[0]?.aborted).toBe(true);
    expect(cloudStops).toHaveLength(0);

    const cBox2 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox2, { target: { value: "Cloud 2" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    expect(cloudSignals[1]?.aborted).toBe(false);

    // Unmount -> aborts second reader, 0 /stop calls
    cloudView.unmount();
    expect(cloudSignals[1]?.aborted).toBe(true);
    expect(cloudStops).toHaveLength(0);
  });

  it("handles terminal stream_done chat_unavailable (reconciles via reload), committed error/timeout/cut outcomes, and persisted message.stopReason notes including empty stream_error in ManutThread & CloudChatPage", async () => {
    // 1. Persisted stopReason notes on reload in ManutThread (non-empty + empty stream_error)
    let savedForDrop = false;
    const persisted: TestMessage[] = [
      { id: "m1", from: "owner", text: "Q1", at: iso(NOW - 100_000) },
      { id: "m2", from: "buddy", text: "Partial stopped reply", at: iso(NOW - 90_000), stopReason: "stopped" },
      { id: "m3", from: "buddy", text: "Timed out partial", at: iso(NOW - 80_000), stopReason: "stream_timeout" },
      { id: "m4", from: "buddy", text: "Cut partial", at: iso(NOW - 70_000), stopReason: "cut" },
      { id: "m5", from: "buddy", text: "", at: iso(NOW - 60_000), stopReason: "stream_error" },
    ];
    const { api, streams } = makeStreamingApi({
      onThreadRead: () =>
        savedForDrop
          ? [
              ...persisted,
              { id: "m6", from: "owner", text: "Commit uncertain", at: iso(NOW) },
              { id: "m7", from: "buddy", text: "Saved despite chat_unavailable!", at: iso(NOW + 100) },
            ]
          : persisted,
    });
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // Verify all 4 persisted stopReason notes rendered cleanly
    const notes = screen.getAllByTestId("companion-stop-reason");
    expect(notes.map((n) => n.textContent)).toEqual([
      LIVE_ANSWERS_WORDS.en.stopped,
      LIVE_ANSWERS_WORDS.en.timedOut,
      LIVE_ANSWERS_WORDS.en.interrupted,
      LIVE_ANSWERS_WORDS.en.streamError,
    ]);
    // Empty-text stream_error bubble shows ONLY the note (no empty pf-text paragraph, no Copy/Quote buttons)
    const emptyErrBubble = document.querySelector('article[data-message="cht-1/m5"]');
    expect(emptyErrBubble).toBeTruthy();
    expect(emptyErrBubble?.querySelector(".pf-text")).toBeNull();
    expect(emptyErrBubble?.querySelector('[data-testid="reply-quote"]')).toBeNull();
    expect(emptyErrBubble?.querySelector('[data-testid="reply-copy"]')).toBeNull();

    // 2. stream_done committed:false + error:"chat_unavailable" triggers reload reconciliation (no double-send prompt)
    savedForDrop = true;
    fireEvent.change(box, { target: { value: "Commit uncertain" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "error",
          committed: false,
          model: "alpha-4",
          error: "chat_unavailable",
          costSatang: 0,
        },
      });
    });
    expect(await screen.findByText("Saved despite chat_unavailable!")).toBeTruthy();
    expect(screen.queryByTestId("companion-receipt")).toBeNull();

    // 3. Committed outcome: "error" announces announceFailed (NOT announceDone) and shows streamError + Continue/Try again
    fireEvent.change(box, { target: { value: "Upstream fails mid-stream" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "error",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m8", from: "owner", text: "Upstream fails mid-stream", at: iso(NOW + 200) },
          answer: { id: "m9", from: "buddy", text: "Partial before upstream fail", at: iso(NOW + 300), stopReason: "stream_error" },
          costSatang: 1,
        },
      });
    });
    expect(screen.getByTestId("companion-announce").textContent).toBe(LIVE_ANSWERS_WORDS.en.announceFailed);
    expect(screen.getByTestId("companion-stopped-label").textContent).toBe(LIVE_ANSWERS_WORDS.en.streamError);
    expect(screen.getByTestId("companion-continue")).toBeTruthy();
    expect(screen.getByTestId("companion-try-again")).toBeTruthy();
    view.unmount();

    // 4. Same verification in CloudChatPage: persisted stopReasons + chat_unavailable drop reconcile + committed error outcome
    let cloudSaved = false;
    const cloudPersisted: TestMessage[] = [
      { id: "c1", from: "buddy", text: "Cloud cut text", at: iso(NOW - 50_000), stopReason: "cut" },
      { id: "c2", from: "buddy", text: "", at: iso(NOW - 40_000), stopReason: "stream_error" },
    ];
    const cloudStreams: Array<{ finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-parity") {
          const msgs = cloudSaved
            ? [
                ...cloudPersisted,
                { id: "c3", from: "owner", text: "Cloud uncertain", at: iso(NOW) },
                { id: "c4", from: "buddy", text: "Cloud answer landed!", at: iso(NOW + 50) },
              ]
            : cloudPersisted;
          return { status: 200, body: { thread: { id: "cht-parity" }, messages: msgs, next: null } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          cloudStreams.push({ finish: resolve });
        }),
    });
    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-parity"
        title="Parity chat"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const cloudNotes = await screen.findAllByTestId("cloud-chat-stop-reason");
    expect(cloudNotes.map((n) => n.textContent)).toEqual([
      LIVE_ANSWERS_WORDS.en.interrupted,
      LIVE_ANSWERS_WORDS.en.streamError,
    ]);
    const emptyCloudBubble = document.querySelector('article[data-message="c2"]');
    expect(emptyCloudBubble?.querySelector(".pf-text")).toBeNull();
    expect(emptyCloudBubble?.querySelector('[data-testid="reply-quote"]')).toBeNull();

    const cBox = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    cloudSaved = true;
    fireEvent.change(cBox, { target: { value: "Cloud uncertain" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      cloudStreams[0]!.finish({
        kind: "stream_done",
        frame: { type: "done", outcome: "error", committed: false, model: "alpha-4", error: "chat_unavailable", costSatang: 0 },
      });
    });
    expect(await screen.findByText("Cloud answer landed!")).toBeTruthy();
    expect(screen.queryByTestId("cloud-reply-error")).toBeNull();

    fireEvent.change(cBox, { target: { value: "Cloud timeout" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      cloudStreams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "stream_timeout",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-parity" },
          message: { id: "c5", from: "owner", text: "Cloud timeout", at: iso(NOW + 200) },
          answer: { id: "c6", from: "buddy", text: "Partial before timeout", at: iso(NOW + 300), stopReason: "stream_timeout" },
          costSatang: 1,
        },
      });
    });
    expect(screen.getByTestId("cloud-chat-announce").textContent).toBe(LIVE_ANSWERS_WORDS.en.announceFailed);
    expect(screen.getByTestId("cloud-chat-stopped-label").textContent).toBe(LIVE_ANSWERS_WORDS.en.timedOut);
  });

  it("follows scroll in CloudChatPage when at bottom, never yanks scrolled-up readers, and jumps to bottom on JumpToBottomButton click", async () => {
    const cloudStreams: Array<{ emitDelta: (t: string) => void; finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-scroll") {
          return {
            status: 200,
            body: {
              thread: { id: "cht-scroll" },
              messages: [{ id: "m1", from: "buddy", text: "Start", at: iso(NOW - 10_000) }],
              next: null,
            },
          };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          cloudStreams.push({
            emitDelta: (t) => req.onDelta?.(t),
            finish: resolve,
          });
        }),
    });

    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-scroll"
        title="Scroll chat"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );

    const scroller = await screen.findByTestId<HTMLDivElement>("cloud-chat-scroll");
    await screen.findByText("Start");

    let scrollHeightVal = 1200;
    Object.defineProperty(scroller, "scrollHeight", { get: () => scrollHeightVal, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 400, configurable: true });

    // Start streaming while at bottom -> user scrolls up away from bottom (dist = 600 > 160).
    const box = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(box, { target: { value: "Stream long" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    scroller.scrollTop = 200;
    fireEvent.scroll(scroller);
    const jumpBtn = screen.getByTestId("chat-jump-bottom");
    expect(jumpBtn).toBeTruthy();

    // New streaming content arrives while scrolled up: scrollTop MUST NOT be yanked to scrollHeight!
    scrollHeightVal = 1500;
    act(() => {
      cloudStreams[0]!.emitDelta("More streamed words...");
    });
    await waitFor(() => expect(screen.getByTestId("cloud-chat-streaming").textContent).toContain("More streamed words..."));
    expect(scroller.scrollTop).toBe(200);

    // Clicking JumpToBottomButton snaps to bottom and hides the button.
    fireEvent.click(jumpBtn);
    expect(scroller.scrollTop).toBe(1500);
    expect(screen.queryByTestId("chat-jump-bottom")).toBeNull();
  });

  it("guards uncommitted Continue against concurrent clicks, fresh composer sends, and 401 session_ended during reconcile", async () => {
    let resolveCompanion: ((ans: WebAnswer) => void) | null = null;
    let companionCalls = 0;
    const onSessionEnded = vi.fn();
    const { api, streams } = makeStreamingApi({
      stopResult: { ok: true, delivered: false },
      onCompanionRead: () => {
        companionCalls += 1;
        if (companionCalls === 1) {
          return Promise.resolve({ status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } });
        }
        return new Promise<WebAnswer>((resolve) => {
          resolveCompanion = resolve;
        });
      },
    });
    render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        onSessionEnded={onSessionEnded}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 1. Stop mid-stream with uncommitted partial -> double-click Continue while reconcile is pending -> only 1 reconcile, then fresh send supersedes Continue!
    fireEvent.change(box, { target: { value: "First turn" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    act(() => {
      streams[0]!.emitStart();
      streams[0]!.emitDelta("Half answer");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("Half answer"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
    });
    const contBtn = await screen.findByTestId<HTMLButtonElement>("companion-continue");
    fireEvent.click(contBtn);
    expect(contBtn.disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>("companion-try-again").disabled).toBe(true);
    fireEvent.click(contBtn); // second rapid click ignored
    expect(companionCalls).toBe(2);

    // User sends a fresh message while Continue's reconcile is still pending.
    fireEvent.change(box, { target: { value: "New fresh question" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(api.sendStream).toHaveBeenCalledTimes(2);
    expect(streams[1]!.text).toBe("New fresh question");

    // Resolving stale reconcile MUST bail out cleanly without sending continuePrompt!
    await act(async () => {
      resolveCompanion?.({ status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(api.sendStream).toHaveBeenCalledTimes(2);

    // 2. Stop Turn 2 uncommitted -> click Continue -> reconcile returns 401 session_ended -> calls onSessionEnded and does NOT send continuePrompt!
    act(() => {
      streams[1]!.emitStart();
      streams[1]!.emitDelta("Second partial");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("Second partial"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
    });
    fireEvent.click(await screen.findByTestId("companion-continue"));
    await act(async () => {
      resolveCompanion?.({ status: 401, body: { error: "session_ended" } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(api.sendStream).toHaveBeenCalledTimes(2);
    cleanup();

    // 3. CloudChatPage uncommitted Continue guard: double-click disabled during reconcile, fresh send cancels Continue,
    // and failed / 401 session_ended reconcile preserves activeTurn without firing continuePrompt.
    let resolveCloudReconcile: ((r: CloudReply) => void) | null = null;
    let cloudReads = 0;
    const cloudEnded = vi.fn();
    const cloudStreams: Array<{ emitStart: () => void; emitDelta: (t: string) => void; text: string }> = [];
    const cloudClientGuarded = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-cont") {
          cloudReads += 1;
          if (cloudReads === 1) {
            return { status: 200, body: { thread: { id: "cht-cont" }, messages: [], next: null } };
          }
          return new Promise<CloudReply>((resolve) => {
            resolveCloudReconcile = resolve;
          });
        }
        if (r.path === "/v1/web/chat/stop") {
          return { status: 200, body: { ok: true, delivered: false } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          const bodyObj = req.body as { text?: string };
          cloudStreams.push({
            text: bodyObj.text ?? "",
            emitStart: () => req.onStart?.({ type: "start", requestId: req.requestId, model: "alpha-4", seenAt: iso(NOW) }),
            emitDelta: (t) => req.onDelta?.(t),
          });
        }),
    });
    render(
      <CloudChatPage
        client={cloudClientGuarded}
        workspace={WS_A}
        thread="cht-cont"
        title="Continue guard"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={cloudEnded}
      />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Cloud first" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    act(() => {
      cloudStreams[0]!.emitStart();
      cloudStreams[0]!.emitDelta("Cloud partial");
    });
    await waitFor(() => expect(screen.getByTestId("cloud-chat-streaming").textContent).toContain("Cloud partial"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
    });
    const cloudCont = await screen.findByTestId<HTMLButtonElement>("cloud-chat-continue");
    fireEvent.click(cloudCont);
    expect(cloudCont.disabled).toBe(true);
    fireEvent.click(cloudCont);
    expect(cloudReads).toBe(2);

    // Send fresh message while CloudChatPage Continue reconcile is pending -> stale reconcile must bail out!
    fireEvent.change(cBox, { target: { value: "Cloud fresh" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    expect(cloudStreams).toHaveLength(2);
    expect(cloudStreams[1]!.text).toBe("Cloud fresh");
    await act(async () => {
      resolveCloudReconcile?.({ status: 200, body: { thread: { id: "cht-cont" }, messages: [], next: null } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cloudStreams).toHaveLength(2);

    // Stop Turn 2 uncommitted -> click Continue -> reconcile fails (503) -> preserves activeTurn & never fires continuePrompt;
    // retry Continue -> reconcile returns 401 session_ended -> calls ended(), preserves activeTurn & never fires continuePrompt!
    act(() => {
      cloudStreams[1]!.emitStart();
      cloudStreams[1]!.emitDelta("Cloud second partial");
    });
    await waitFor(() => expect(screen.getByTestId("cloud-chat-streaming").textContent).toContain("Cloud second partial"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
    });
    fireEvent.click(await screen.findByTestId("cloud-chat-continue"));
    await act(async () => {
      resolveCloudReconcile?.({ status: 503, body: { error: "unavailable" } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cloudStreams).toHaveLength(2);
    expect(screen.getByTestId("cloud-chat-stopped-bar")).toBeTruthy();
    expect(screen.getByTestId("cloud-chat-partial").textContent).toContain("Cloud second partial");

    fireEvent.click(screen.getByTestId("cloud-chat-continue"));
    await act(async () => {
      resolveCloudReconcile?.({ status: 401, body: { error: "session_ended" } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cloudEnded).toHaveBeenCalledTimes(1);
    expect(cloudStreams).toHaveLength(2);
    expect(screen.getByTestId("cloud-chat-stopped-bar")).toBeTruthy();
  });

  it("covers polish fixes: .pc-stop-inline focus recovery, paste-only queued follow-up, editQueuedFollowUp exclusivity, and masked dropped-reconcile", async () => {
    // 1. Composer .pc-stop-inline focus recovery when working transitions true -> false
    const onStop = vi.fn();
    const cView = render(
      <Composer label="Message" sendLabel="Send" stopLabel="Stop" queueLabel="Queue" working={true} onStop={onStop} locked={false} send={vi.fn()} />,
    );
    const cBox = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    fireEvent.change(cBox, { target: { value: "Drafting next turn" } });
    const inlineStop = screen.getByTestId<HTMLButtonElement>("phone-stop");
    inlineStop.focus();
    expect(document.activeElement).toBe(inlineStop);
    cView.rerender(
      <Composer label="Message" sendLabel="Send" stopLabel="Stop" queueLabel="Queue" working={false} onStop={onStop} locked={false} send={vi.fn()} />,
    );
    expect(document.activeElement).toBe(cBox);
    cView.unmount();

    // 2. Paste-only queued follow-up dispatches non-empty text + file, and masked dropped-reconcile matches maskSecrets(text)
    const syntheticToken = ["sk", "ant", "api03", "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6"].join("-");
    const secretText = `Check ${syntheticToken} please`;
    const maskedOwner = maskSecrets(secretText);
    expect(maskedOwner).not.toBe(secretText);
    let serverReturnedMasked = false;
    const { api, streams } = makeStreamingApi({
      onThreadRead: () =>
        serverReturnedMasked
          ? [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000) },
              { id: "m3", from: "owner", text: maskedOwner, at: iso(NOW) },
              { id: "m4", from: "buddy", text: "Masked message reconciled!", at: iso(NOW + 200) },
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

    // Start Turn 1
    fireEvent.change(box, { target: { value: "Turn 1" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Paste a 1,600-char text with empty typed text -> collapses to paste chip -> click Queue ->
    // Turn 1 completes cleanly -> Turn 2 auto-dispatches with non-empty text (NOT "") + file!
    const longPaste = "A".repeat(1_600);
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? longPaste : ""),
      },
    });
    expect(screen.getByTestId("composer-paste-chip")).toBeTruthy();
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(screen.getByTestId("companion-queued")).toBeTruthy();

    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m10", from: "owner", text: "Turn 1", at: iso(NOW) },
          answer: { id: "m11", from: "buddy", text: "Done 1", at: iso(NOW + 100) },
          costSatang: 1,
        },
      });
    });
    await waitFor(() => expect(api.sendStream).toHaveBeenCalledTimes(2));
    expect(streams[1]!.text.trim().length).toBeGreaterThan(0);
    expect(streams[1]!.file?.text).toBe(longPaste);

    // While Turn 2 is running, attach a file + type text, queue it, then paste a long text creating a new chip,
    // then click Edit on the queued item: restored file MUST clear the newly pasted chip so both never coexist.
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "rice,48\neggs,5" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "prices.csv" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    expect(screen.getByTestId("chat-attached")).toBeTruthy();
    fireEvent.change(box, { target: { value: "Check prices" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    expect(screen.getByTestId("companion-queued")).toBeTruthy();

    const secondPaste = "B".repeat(1_600);
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? secondPaste : ""),
      },
    });
    expect(screen.getByTestId("composer-paste-chip")).toBeTruthy();
    // File + pasted chip clash on Edit: NEVER drop either! Pasted chip stays in composer while queued item moves to a paused card.
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    expect(screen.queryByTestId("companion-queued")).toBeNull();
    expect(screen.getByTestId("composer-paste-chip")).toBeTruthy();
    expect(screen.getByTestId("companion-paused").textContent).toContain("Check prices");
    // Once the user removes the conflicting paste chip, clicking Edit on the paused card restores prices.csv + "Check prices".
    fireEvent.click(screen.getByTestId("composer-paste-remove"));
    expect(screen.queryByTestId("composer-paste-chip")).toBeNull();
    fireEvent.click(screen.getByTestId("companion-paused-edit"));
    expect(screen.queryByTestId("companion-paused")).toBeNull();
    expect(screen.getByTestId("chat-attached").textContent).toContain("prices.csv");
    expect(box.value).toBe("Check prices");
    // Remove restored attachment and clear draft before completing Turn 2
    fireEvent.click(screen.getByTestId("chat-attached-remove"));
    fireEvent.change(box, { target: { value: "" } });

    // Complete Turn 2 cleanly
    await act(async () => {
      streams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m12", from: "owner", text: streams[1]!.text, at: iso(NOW + 200) },
          answer: { id: "m13", from: "buddy", text: "Done 2", at: iso(NOW + 300) },
          costSatang: 1,
        },
      });
    });

    // Masked dropped-reconcile in ManutThread: send secret text -> drop stream -> server stores masked owner text -> reconciles cleanly!
    serverReturnedMasked = true;
    fireEvent.change(box, { target: { value: secretText } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[2]!.finish({ kind: "stream_dropped" });
    });
    expect(await screen.findByText("Masked message reconciled!")).toBeTruthy();
    expect(screen.queryByTestId("companion-unconfirmed-drop")).toBeNull();
    cleanup();

    // Masked dropped-reconcile in CloudChatPage: server stores maskSecrets(text) -> reconciles cleanly!
    let cloudMaskedSaved = false;
    const cloudMaskedStreams: Array<{ finish: (r: CloudStreamReply) => void }> = [];
    const maskedCloudClient = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-masked") {
          const msgs = cloudMaskedSaved
            ? [
                { id: "cm1", from: "owner", text: maskedOwner, at: iso(NOW) },
                { id: "cm2", from: "buddy", text: "Cloud masked reconciled!", at: iso(NOW + 50) },
              ]
            : [];
          return { status: 200, body: { thread: { id: "cht-masked" }, messages: msgs, next: null } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          cloudMaskedStreams.push({ finish: resolve });
        }),
    });
    render(
      <CloudChatPage
        client={maskedCloudClient}
        workspace={WS_A}
        thread="cht-masked"
        title="Masked chat"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const mcBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    cloudMaskedSaved = true;
    fireEvent.change(mcBox, { target: { value: `  ${secretText}  ` } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      cloudMaskedStreams[0]!.finish({ kind: "stream_dropped" });
    });
    expect(await screen.findByText("Cloud masked reconciled!")).toBeTruthy();
    expect(screen.queryByTestId("cloud-reply-error")).toBeNull();
  });
});

function nobodyMacBackend(): MacBackend {
  return {
    vault: memoryVault(),
    timers: systemTimers,
    now: () => NOW,
    passkeys: { available: false, create: () => Promise.reject(new Error("none")), get: () => Promise.reject(new Error("none")) },
    relay: async () => "on",
    pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => ({ ok: false, end: { why: "refused" } }),
  };
}

describe("Zero-data-loss drafts, Stop gating, visible-only Escape & overlay tiers, dropped reconcile & 30s timer", () => {
  it("preserves queued B + draft C in ManutThread across Stop, dropped failure, refusal, session end, and unmount (never auto-sending)", async () => {
    // 1. Stop: A (committed partial) + queued B + draft C -> composer holds "B\n\nC"
    const { api, streams } = makeStreamingApi();
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    fireEvent.change(box, { target: { value: "Turn A" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box, { target: { value: "Queued B" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Draft C" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "stopped",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m10", from: "owner", text: "Turn A", at: iso(NOW) },
          answer: { id: "m11", from: "buddy", text: "Partial A", at: iso(NOW + 50), stopReason: "stopped" },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("Queued B\n\nDraft C");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.text).toBe("Queued B\n\nDraft C");
    expect(api.sendStream).toHaveBeenCalledTimes(1);

    // 2. Dropped failure: queued B + draft C -> composer holds "B2\n\nC2"
    fireEvent.change(box, { target: { value: "Turn drop" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box, { target: { value: "Queued B2" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Draft C2" } });
    await act(async () => {
      streams[1]!.finish({ kind: "stream_dropped" });
    });
    expect(box.value).toBe("Queued B2\n\nDraft C2");
    expect(api.sendStream).toHaveBeenCalledTimes(2);

    // 3. Refusal (429): queued B3 + draft C3 -> composer holds "B3\n\nC3"
    fireEvent.change(box, { target: { value: "Turn refuse" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box, { target: { value: "Queued B3" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Draft C3" } });
    await act(async () => {
      streams[2]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("Queued B3\n\nDraft C3");
    expect(api.sendStream).toHaveBeenCalledTimes(3);

    // 4. Session end (401 session_ended): queued B4 + draft C4 -> composer holds "B4\n\nC4"
    fireEvent.change(box, { target: { value: "Turn session end" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box, { target: { value: "Queued B4" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Draft C4" } });
    await act(async () => {
      streams[3]!.finish({ kind: "json", status: 401, body: { error: "session_ended" } });
    });
    expect(box.value).toBe("Queued B4\n\nDraft C4");
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.text).toBe("Queued B4\n\nDraft C4");
    expect(api.sendStream).toHaveBeenCalledTimes(4);
    view.unmount();

    // 5. Unmount / workspace switch with queued B5 + draft C5 -> BOTH survive in sessionStorage as "B5\n\nC5"
    sessionStorage.clear();
    const { api: api2 } = makeStreamingApi();
    const view2 = render(
      <ManutThread s={appEn} api={api2} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box2, { target: { value: "Turn unmount" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box2, { target: { value: "Queued B5" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box2, { target: { value: "Draft C5" } });
    view2.unmount();
    expect(readCompanionDraft({ person: WS_A.you!, workspace: WS_A.id })?.text).toBe("Queued B5\n\nDraft C5");
  });

  it("preserves queued B + draft C in CloudChatPage across Stop, dropped failure, refusal, session end, and unmount (never auto-sending)", async () => {
    const cloudStreams: Array<{ finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-keep") {
          return { status: 200, body: { thread: { id: "cht-keep" }, messages: [], next: null } };
        }
        if (r.path === "/v1/web/chat/stop") {
          return { status: 200, body: { ok: true, delivered: true } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          cloudStreams.push({ finish: resolve });
        }),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const view = render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-keep"
        title="Keep drafts"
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
    const box = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);

    // 1. Stop: A (committed partial) + queued B + draft C -> composer holds "B\n\nC"
    fireEvent.change(box, { target: { value: "Cloud A" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(box, { target: { value: "Cloud B" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Cloud C" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      cloudStreams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "stopped",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-keep" },
          message: { id: "m1", from: "owner", text: "Cloud A", at: iso(NOW) },
          answer: { id: "m2", from: "buddy", text: "Partial", at: iso(NOW + 50), stopReason: "stopped" },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("Cloud B\n\nCloud C");
    expect(cloudStreams).toHaveLength(1);

    // 2. Dropped failure: queued B2 + draft C2 -> "Cloud B2\n\nCloud C2"
    fireEvent.change(box, { target: { value: "Cloud drop" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(box, { target: { value: "Cloud B2" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Cloud C2" } });
    await act(async () => {
      cloudStreams[1]!.finish({ kind: "stream_dropped" });
    });
    expect(box.value).toBe("Cloud B2\n\nCloud C2");

    // 3. Refusal (429): refused A3 + queued B3 + draft C3 -> ALL THREE preserved in chronological order!
    fireEvent.change(box, { target: { value: "Cloud A3" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(box, { target: { value: "Cloud B3" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Cloud C3" } });
    await act(async () => {
      cloudStreams[2]!.finish({ kind: "json", status: 429, body: { error: "rate_limited" } });
    });
    expect(box.value).toBe("Cloud A3\n\nCloud B3\n\nCloud C3");

    // 4. Session end (401 session_ended): A4 + queued B4 + draft C4 -> ALL THREE preserved!
    fireEvent.change(box, { target: { value: "Cloud A4" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(box, { target: { value: "Cloud B4" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Cloud C4" } });
    await act(async () => {
      cloudStreams[3]!.finish({ kind: "json", status: 401, body: { error: "session_ended" } });
    });
    expect(box.value).toBe("Cloud A4\n\nCloud B4\n\nCloud C4");

    // 5. Unmount & remount with queued B5 + draft C5 -> BOTH survive!
    fireEvent.change(box, { target: { value: "Cloud A5" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(box, { target: { value: "Cloud B5" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Cloud C5" } });
    view.unmount();

    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-keep"
        title="Keep drafts"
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
    const boxAgain = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    expect(boxAgain.value).toBe("Cloud B5\n\nCloud C5");
  });

  it("preserves confirmed uncommitted 0-char Stop message A in chronological order with B and C, on auto-sent follow-up, and after Try again (ManutThread & CloudChatPage)", async () => {
    // 1. ManutThread: A (confirmed uncommitted 0-char stop) + queued B + draft C -> "Stop A\n\nQueue B\n\nDraft C"
    const { api, streams } = makeStreamingApi({ stopResult: { ok: true, delivered: true } });
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    fireEvent.change(box, { target: { value: "Stop A" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box, { target: { value: "Queue B" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Draft C" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      streams[0]!.finish({ kind: "stream_done", frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 } });
      await Promise.resolve();
    });
    expect(box.value).toBe("Stop A\n\nQueue B\n\nDraft C");

    // 2. ManutThread: Try again on a failed row -> confirmed uncommitted 0-char Stop -> failed row's words MUST survive!
    fireEvent.change(box, { target: { value: "Retry me later" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[1]!.finish({ kind: "json", status: 503, body: { error: "unavailable" } });
    });
    // User starts typing something else, then clicks Try again on the failed row and stops it with confirmed 0-char stop.
    fireEvent.change(box, { target: { value: "Newer draft" } });
    fireEvent.click(await screen.findByTestId("companion-again"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      streams[2]!.finish({ kind: "stream_done", frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 } });
      await Promise.resolve();
    });
    expect(box.value).toBe("Retry me later\n\nNewer draft");
    view.unmount();

    // 3. CloudChatPage: confirmed uncommitted 0-char Stop with B + C, auto-sent follow-up stop, AND auto-sent follow-up refusal!
    const cloudStreams: Array<{ text: string; finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-zero") {
          return { status: 200, body: { thread: { id: "cht-zero" }, messages: [], next: null } };
        }
        if (r.path === "/v1/web/chat/stop") {
          return { status: 200, body: { ok: true, delivered: true } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          cloudStreams.push({ text: (req.body as { text?: string }).text ?? "", finish: resolve });
        }),
    });
    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-zero"
        title="Zero stop"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);

    // Confirmed uncommitted 0-char Stop with B + C
    fireEvent.change(cBox, { target: { value: "Cloud Stop A" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(cBox, { target: { value: "Cloud Queue B" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(cBox, { target: { value: "Cloud Draft C" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      cloudStreams[0]!.finish({ kind: "stream_done", frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 } });
      await Promise.resolve();
    });
    expect(cBox.value).toBe("Cloud Stop A\n\nCloud Queue B\n\nCloud Draft C");

    // Auto-sent follow-up stopped with confirmed 0-char stop -> MUST survive!
    fireEvent.change(cBox, { target: { value: "Cloud Turn 1" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(cBox, { target: { value: "Auto follow-up stopped" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await act(async () => {
      cloudStreams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-zero" },
          message: { id: "m1", from: "owner", text: "Cloud Turn 1", at: iso(NOW) },
          answer: { id: "m2", from: "buddy", text: "Done 1", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    await waitFor(() => expect(cloudStreams).toHaveLength(3));
    expect(cloudStreams[2]!.text).toBe("Auto follow-up stopped");
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      cloudStreams[2]!.finish({ kind: "stream_done", frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 } });
      await Promise.resolve();
    });
    expect(cBox.value).toBe("Auto follow-up stopped");

    // Auto-sent follow-up REFUSED (429) in CloudChatPage -> MUST preserve words (never dropped)!
    fireEvent.change(cBox, { target: { value: "Cloud Turn 2" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(cBox, { target: { value: "Auto follow-up refused" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    await act(async () => {
      cloudStreams[3]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-zero" },
          message: { id: "m3", from: "owner", text: "Cloud Turn 2", at: iso(NOW + 100) },
          answer: { id: "m4", from: "buddy", text: "Done 2", at: iso(NOW + 150) },
          costSatang: 1,
        },
      });
    });
    await waitFor(() => expect(cloudStreams).toHaveLength(5));
    expect(cloudStreams[4]!.text).toBe("Auto follow-up refused");
    await act(async () => {
      cloudStreams[4]!.finish({ kind: "json", status: 429, body: { error: "rate_limited" } });
    });
    expect(cBox.value).toBe("Auto follow-up refused");
  });

  it("joins B + C on editQueuedFollowUp when compatible, and keeps a paused card (never auto-sent) on quote/file clash or >8000-char overflow in ManutThread & CloudChatPage", async () => {
    // 1. ManutThread: Edit with draft C joins "Queued B\n\nDraft C"; quote clash and >8000 overflow stay paused with Edit & Remove
    const { api, streams } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Reply one for quoting.", at: iso(NOW - 60_000) },
        { id: "m3", from: "buddy", text: "Reply two for quoting.", at: iso(NOW - 30_000) },
      ],
    });
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    fireEvent.change(box, { target: { value: "Active turn" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Compatible Edit with draft C in box -> joins "Queued B\n\nDraft C"
    fireEvent.change(box, { target: { value: "Queued B" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "Draft C" } });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    expect(box.value).toBe("Queued B\n\nDraft C");

    // Quote clash on Edit -> moves B to paused card (NEVER drops C or C's quote!) and NEVER auto-sends on clean done!
    const quoteBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(quoteBtns[0]!);
    fireEvent.change(box, { target: { value: "Quoted B" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.click(quoteBtns[1]!);
    fireEvent.change(box, { target: { value: "Quoted C" } });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    expect(box.value).toBe("Quoted C");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Reply two");
    expect(screen.getByTestId("companion-paused").textContent).toContain("Quoted B");

    // Finishing the active turn MUST NOT auto-send the paused card!
    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m4", from: "owner", text: "Active turn", at: iso(NOW) },
          answer: { id: "m5", from: "buddy", text: "Done active.", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    expect(api.sendStream).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("companion-paused").textContent).toContain("Quoted B");
    fireEvent.click(screen.getByTestId("companion-paused-remove"));
    expect(screen.queryByTestId("companion-paused")).toBeNull();
    fireEvent.click(screen.getByTestId("composer-quote-remove"));

    // >8000-char overflow on Edit -> keeps paused card with Edit & Remove instead of truncating!
    fireEvent.change(box, { target: { value: "Long turn" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box, { target: { value: "B".repeat(5_000) } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: "C".repeat(5_000) } });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    expect(box.value).toBe("C".repeat(5_000));
    expect(screen.getByTestId("companion-paused")).toBeTruthy();
    view.unmount();

    // 2. CloudChatPage: Edit with draft C joins "Cloud B\n\nCloud C"; >8000 overflow keeps paused card
    const cloudStreams: Array<{ finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-edit") {
          return { status: 200, body: { thread: { id: "cht-edit" }, messages: [], next: null } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          cloudStreams.push({ finish: resolve });
        }),
    });
    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-edit"
        title="Edit queue"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Cloud active" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(cBox, { target: { value: "Cloud B" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(cBox, { target: { value: "Cloud C" } });
    fireEvent.click(screen.getByTestId("cloud-chat-queued-edit"));
    expect(cBox.value).toBe("Cloud B\n\nCloud C");

    fireEvent.change(cBox, { target: { value: "B".repeat(5_000) } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(cBox, { target: { value: "C".repeat(5_000) } });
    fireEvent.click(screen.getByTestId("cloud-chat-queued-edit"));
    expect(cBox.value).toBe("C".repeat(5_000));
    expect(screen.getByTestId("cloud-chat-paused")).toBeTruthy();
  });

  it("hides Stop and ignores Escape when using real companionApi(client) with canStream: false", async () => {
    const stops: unknown[] = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/companion") {
          return { status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } };
        }
        if (r.path === "/v1/web/chat/threads/cht-1") {
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: [], next: null } };
        }
        if (r.path === "/v1/web/chat/stop") {
          stops.push(r.body);
          return { status: 200, body: { ok: true, delivered: true } };
        }
        if (r.path === "/v1/web/chat/messages") {
          return new Promise<CloudReply>(() => {});
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      // No sendStream -> client.canStream is false (iOS native transport path)
    });
    expect(client.canStream).toBe(false);
    const realApi = {
      ...companionApi(client),
      passOn: vi.fn(async (): Promise<WebAnswer> => ({ status: 200, body: {} })),
    };
    expect(realApi.sendStream).toBeUndefined();
    expect(realApi.stopChatTurn).toBeUndefined();

    render(
      <ManutThread s={appEn} api={realApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Non-streaming message" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // NO Stop button rendered and Escape MUST NOT attempt to stop or show "Stopping…"!
    expect(screen.queryByTestId("phone-stop")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(stops).toHaveLength(0);
    expect(screen.getByTestId("companion-turn-phase").textContent).not.toContain(LIVE_ANSWERS_WORDS.en.stopping);
  });

  it("stops ONLY the visible chat on Escape, and closes CharacterSheet or PhoneFrame specialist panel at overlay tier before stopping a stream", async () => {
    // 1. Hidden ManutThread (visible={false}) MUST NOT stop on Escape
    const { api, stops } = makeStreamingApi();
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live visible={false} onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Hidden stream" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(stops).toHaveLength(0);
    view.unmount();

    // 2. CharacterSheet open over a visible streaming ManutThread: 1st Escape closes CharacterSheet ONLY; stream keeps running!
    const { api: api2, stops: stops2 } = makeStreamingApi();
    const onSheetClose = vi.fn();
    const view2 = render(
      <>
        <ManutThread s={appEn} api={api2} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live visible={true} onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />
        <CharacterSheet onClose={onSheetClose} onSave={vi.fn()} />
      </>,
    );
    const box2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box2, { target: { value: "Stream behind sheet" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onSheetClose).toHaveBeenCalledTimes(1);
    expect(stops2).toHaveLength(0);
    view2.unmount();

    // 3. PhoneFrame specialist panel open over a streaming chat: 1st Escape closes specialist panel ONLY and leaves stream running!
    const panelStreamStop = vi.fn();
    function StreamProbe() {
      useEscape(true, panelStreamStop, "stream");
      return null;
    }
    const prefs = createMemoryPrefsStore();
    const hostStops: unknown[] = [];
    const host: MobileHost = {
      YourMac: () => null,
      prefs,
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS_A] } };
          if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [], canSend: true } };
          if (r.path === "/v1/web/chat/threads/cmp-1") {
            return {
              status: 200,
              body: {
                thread: { id: "cmp-1", segment: 1 },
                messages: [{ id: "m1", from: "buddy", text: "Handled it.\nSigned by Nam", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/approvals") return { status: 200, body: { state: r.query?.state, approvals: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/chat/stop") {
            hostStops.push(r.body);
            return { status: 200, body: { ok: true, delivered: true } };
          }
          return { status: 200, body: {} };
        },
        sendStream: async (req) =>
          new Promise((resolve) => {
            req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          }),
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <StreamProbe />
        <PhoneFrame
          s={phoneStrings()}
          words={phoneWords}
          backend={nobodyMacBackend()}
          practice={false}
          clock={() => NOW}
          specialists={[{ id: "sp-nam", name: "Nam", role: "Sales", status: "idle" }]}
        />
      </MobileHostProvider>,
    );
    const link = await screen.findByTestId("mobile-signed-reply-link");
    // Start a live streaming turn inside PhoneFrame's ManutThread, then open the specialist panel over it.
    const frameBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(frameBox, { target: { value: "Stream behind specialist panel" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.click(link);
    expect(await screen.findByTestId("phone-specialist-panel")).toBeTruthy();

    // 1st Escape: closes the specialist panel at overlay tier ONLY; streaming reply & stream-tier probe stay untouched!
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("phone-specialist-panel")).toBeNull();
    expect(panelStreamStop).not.toHaveBeenCalled();
    expect(hostStops).toHaveLength(0);

    // 2nd Escape: now that the specialist panel is closed and ManutThread is visible again, Escape stops the live stream!
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(hostStops).toHaveLength(1);
  });

  it("never guesses a dropped CloudChatPage answer via findLast and captures synchronous merged IDs for same-tick auto-dispatched follow-ups", async () => {
    // 1. CloudChatPage: dropped stream + unrelated newer buddy message without our owner text -> MUST NOT falsely clear!
    let reloadMsgs: TestMessage[] = [{ id: "m1", from: "buddy", text: "Initial", at: iso(NOW - 60_000) }];
    const cloudStreams: Array<{ finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-nofindlast") {
          return { status: 200, body: { thread: { id: "cht-nofindlast" }, messages: reloadMsgs, next: null } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          cloudStreams.push({ finish: resolve });
        }),
    });
    const view = render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-nofindlast"
        title="No findLast"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "My exact dropped question" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    // Reload contains an unrelated buddy message, NOT our owner message -> MUST stay unconfirmed!
    reloadMsgs = [
      ...reloadMsgs,
      { id: "m2", from: "buddy", text: "Unrelated notice from another workflow", at: iso(NOW) },
    ];
    await act(async () => {
      cloudStreams[0]!.finish({ kind: "stream_dropped" });
    });
    expect(screen.getByTestId("cloud-chat-outgoing")).toBeTruthy();
    expect(screen.getByTestId("cloud-chat-receipt").textContent).toBe(cloudReadsEn.replyUnknown);

    // 2. CloudChatPage same-tick auto-dispatched follow-up: Turn 1 commits (same words "Repeat me"), Turn 2 auto-dispatches
    // in the same microtask and drops; server only has Turn 1's m3/m4 -> Turn 2 MUST NOT match Turn 1's m3/m4!
    fireEvent.change(cBox, { target: { value: "Repeat me" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(cBox, { target: { value: "Repeat me" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    reloadMsgs = [
      ...reloadMsgs,
      { id: "m3", from: "owner", text: "Repeat me", at: iso(NOW + 100) },
      { id: "m4", from: "buddy", text: "Answer to Turn 1", at: iso(NOW + 200) },
    ];
    await act(async () => {
      cloudStreams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-nofindlast" },
          message: { id: "m3", from: "owner", text: "Repeat me", at: iso(NOW + 100) },
          answer: { id: "m4", from: "buddy", text: "Answer to Turn 1", at: iso(NOW + 200) },
          costSatang: 1,
        },
      });
    });
    await waitFor(() => expect(cloudStreams).toHaveLength(3));
    await act(async () => {
      cloudStreams[2]!.finish({ kind: "stream_dropped" });
    });
    // Turn 2's beforeIds MUST include Turn 1's m3/m4, so Turn 2 stays unconfirmed instead of falsely matching m4!
    expect(screen.getByTestId("cloud-chat-outgoing")).toBeTruthy();
    expect(screen.getByTestId("cloud-chat-receipt").textContent).toBe(cloudReadsEn.replyUnknown);
    view.unmount();

    // 3. ManutThread same-tick auto-dispatched follow-up: Turn 1 commits ("Repeat me"), Turn 2 auto-dispatches and drops;
    // server still only has Turn 1's m3/m4 -> Turn 2's beforeKeys MUST include m3/m4 so Turn 2 stays unconfirmed!
    let companionMsgs: TestMessage[] = [
      { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
      { id: "m2", from: "buddy", text: "Hi", at: iso(NOW - 60_000) },
    ];
    const { api, streams } = makeStreamingApi({ onThreadRead: () => companionMsgs });
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const mBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(mBox, { target: { value: "Repeat me" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(mBox, { target: { value: "Repeat me" } });
    fireEvent.click(screen.getByTestId("chat-send"));

    companionMsgs = [
      ...companionMsgs,
      { id: "m3", from: "owner", text: "Repeat me", at: iso(NOW + 100) },
      { id: "m4", from: "buddy", text: "Companion Answer 1", at: iso(NOW + 200) },
    ];
    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m3", from: "owner", text: "Repeat me", at: iso(NOW + 100) },
          answer: { id: "m4", from: "buddy", text: "Companion Answer 1", at: iso(NOW + 200) },
          costSatang: 1,
        },
      });
    });
    await waitFor(() => expect(streams).toHaveLength(2));
    await act(async () => {
      streams[1]!.finish({ kind: "stream_dropped" });
    });
    expect(await screen.findByTestId("companion-unconfirmed-drop")).toBeTruthy();
  });

  it("schedules exactly one 30s follow-up reconcile after a dropped stream returns not_yet and cancels it on unmount/switch/sign-out (ManutThread & CloudChatPage)", async () => {
    // 1. ManutThread: 1st check says not_yet -> 30s timer fires once and displays saved answer!
    let mSaved = false;
    const { api, streams, getThreadReadCount } = makeStreamingApi({
      onThreadRead: () =>
        mSaved
          ? [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hi", at: iso(NOW - 60_000) },
              { id: "m3", from: "owner", text: "Wait for 30s", at: iso(NOW) },
              { id: "m4", from: "buddy", text: "Saved after 25s waitUntil!", at: iso(NOW + 25_000) },
            ]
          : [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hi", at: iso(NOW - 60_000) },
            ],
    });
    const view1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box1 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });

    fireEvent.change(box1, { target: { value: "Wait for 30s" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[0]!.finish({ kind: "stream_dropped" });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("companion-unconfirmed-drop")).toBeTruthy();

    mSaved = true;
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("Saved after 25s waitUntil!")).toBeTruthy();
    expect(screen.queryByTestId("companion-unconfirmed-drop")).toBeNull();

    // Unmount cancels the 30s timer with zero stray reads!
    mSaved = false;
    fireEvent.change(box1, { target: { value: "Drop then unmount" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[1]!.finish({ kind: "stream_dropped" });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const readsAtUnmount = getThreadReadCount();
    view1.unmount();
    await act(async () => {
      vi.advanceTimersByTime(35_000);
      await Promise.resolve();
    });
    expect(getThreadReadCount()).toBe(readsAtUnmount);
    vi.useRealTimers();

    // 2. CloudChatPage: 1st check says not_yet -> 30s timer fires once and displays saved answer; unmount cancels timer!
    let cSaved = false;
    let cloudReadCalls = 0;
    const cloudStreams: Array<{ finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-30s") {
          cloudReadCalls += 1;
          const msgs = cSaved
            ? [
                { id: "c1", from: "owner", text: "Cloud 30s", at: iso(NOW) },
                { id: "c2", from: "buddy", text: "Cloud saved after 25s!", at: iso(NOW + 25_000) },
              ]
            : [];
          return { status: 200, body: { thread: { id: "cht-30s" }, messages: msgs, next: null } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          cloudStreams.push({ finish: resolve });
        }),
    });
    const view2 = render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-30s"
        title="Timer 30s"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });

    fireEvent.change(cBox, { target: { value: "Cloud 30s" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      cloudStreams[0]!.finish({ kind: "stream_dropped" });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("cloud-chat-outgoing")).toBeTruthy();

    cSaved = true;
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("Cloud saved after 25s!")).toBeTruthy();
    expect(screen.queryByTestId("cloud-chat-outgoing")).toBeNull();

    // Unmount before 30s cancels timer cleanly with zero stray reads!
    cSaved = false;
    fireEvent.change(cBox, { target: { value: "Cloud drop unmount" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      cloudStreams[1]!.finish({ kind: "stream_dropped" });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const cloudReadsAtUnmount = cloudReadCalls;
    view2.unmount();
    await act(async () => {
      vi.advanceTimersByTime(35_000);
      await Promise.resolve();
    });
    expect(cloudReadCalls).toBe(cloudReadsAtUnmount);
  });

  it("aborts CloudChatPage mid-stream on cross-tab signed_out with 0 /stop calls, 0 post-sign-out thread reads, 0 leaked 30s timers, and 0 late commits", async () => {
    let threadReadCount = 0;
    const cloudStops: unknown[] = [];
    const cloudStreams: Array<{
      signal: AbortSignal | undefined;
      emitStart: () => void;
      emitDelta: (t: string) => void;
      finish: (r: CloudStreamReply) => void;
    }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-signout") {
          threadReadCount += 1;
          return { status: 200, body: { thread: { id: "cht-signout" }, messages: [], next: null } };
        }
        if (r.path === "/v1/web/chat/stop") {
          cloudStops.push(r.body);
          return { status: 200, body: { ok: true, delivered: true } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          let settled = false;
          const finish = (reply: CloudStreamReply) => {
            if (settled) return;
            settled = true;
            resolve(reply);
          };
          req.signal?.addEventListener("abort", () => finish({ kind: "stream_aborted" }), { once: true });
          cloudStreams.push({
            signal: req.signal,
            emitStart: () => req.onStart?.({ type: "start", requestId: req.requestId, model: "alpha-4", seenAt: iso(NOW) }),
            emitDelta: (t) => req.onDelta?.(t),
            finish,
          });
        }),
    });

    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-signout"
        title="Sign out stream"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const box = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    expect(threadReadCount).toBe(1);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    fireEvent.change(box, { target: { value: "Private cloud message" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    act(() => {
      cloudStreams[0]!.emitStart();
      cloudStreams[0]!.emitDelta("Private cloud partial");
    });

    const sender = new BroadcastChannel("manut-web-session");
    try {
      await act(async () => {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        sender.postMessage("signed_out");
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
    } finally {
      sender.close();
    }

    // Immediate client abort, 0 /stop calls, 0 post-sign-out GET /threads reads, and 0 leaked 30s timers!
    expect(cloudStreams[0]!.signal?.aborted).toBe(true);
    expect(cloudStops).toHaveLength(0);
    expect(threadReadCount).toBe(1);
    expect(screen.queryByTestId("cloud-chat-outgoing")).toBeNull();
    expect(screen.queryByTestId("cloud-chat-streaming")).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(35_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(threadReadCount).toBe(1);

    // Late commit frames after sign-out must be completely ignored.
    await act(async () => {
      cloudStreams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-signout" },
          message: { id: "m9", from: "owner", text: "Private cloud message", at: iso(NOW) },
          answer: { id: "m10", from: "buddy", text: "Leaked cloud reply", at: iso(NOW + 100) },
          costSatang: 1,
        },
      });
      await Promise.resolve();
    });
    expect(screen.queryByText(/Leaked cloud reply/)).toBeNull();
  });

  it("swaps cleanly on editPausedDraft when composer conflicts or overflows (with file/quote cues on cards and hint on paste-chip clash) in ManutThread & CloudChatPage", async () => {
    // 1. ManutThread: quote clash swap + >8000 overflow swap + paste-chip clash hint + file/quote cues
    const { api } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "First reply excerpt", at: iso(NOW - 60_000) },
        { id: "m3", from: "buddy", text: "Second reply excerpt", at: iso(NOW - 30_000) },
      ],
    });
    const view = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Turn running" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Create a quote-clashing paused card B while composer holds quote C
    const quoteBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(quoteBtns[0]!);
    fireEvent.change(box, { target: { value: "Draft B text" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.click(quoteBtns[1]!);
    fireEvent.change(box, { target: { value: "Draft C text" } });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));

    // Paused card shows quote cue alongside Draft B text
    const pausedCard1 = screen.getByTestId("companion-paused");
    expect(pausedCard1.textContent).toContain("Draft B text");
    expect(pausedCard1.textContent).toContain(LIVE_ANSWERS_WORDS.en.quotedPrefix);

    // Clicking Edit on the conflicting paused card SWAPS cleanly (no silent no-op!):
    // composer gets Draft B + First reply quote; paused card gets Draft C + Second reply quote!
    fireEvent.click(screen.getByTestId("companion-paused-edit"));
    expect(box.value).toBe("Draft B text");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("First reply excerpt");
    const swappedCard = screen.getByTestId("companion-paused");
    expect(swappedCard.textContent).toContain("Draft C text");
    expect(swappedCard.textContent).toContain("Second reply excerpt");

    // Clean up quote and test >8000 overflow swap
    fireEvent.click(screen.getByTestId("companion-paused-remove"));
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    const longB = "B".repeat(5_000);
    const longC = "C".repeat(5_000);
    fireEvent.change(box, { target: { value: longB } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box, { target: { value: longC } });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    expect(box.value).toBe(longC);
    expect(screen.getByTestId("companion-paused")).toBeTruthy();
    fireEvent.click(screen.getByTestId("companion-paused-edit"));
    expect(box.value).toBe(longB);
    expect(screen.getByTestId("companion-paused").textContent).toContain("C".repeat(20));

    // File + collapsed paste-chip clash: shows file name cue on paused card and surfaces visible hint instead of silent no-op
    fireEvent.click(screen.getByTestId("companion-paused-remove"));
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "item,price" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "menu.csv" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    fireEvent.change(box, { target: { value: "With file" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.paste(box, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? "P".repeat(1_600) : ""),
      },
    });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    expect(screen.getByTestId("companion-paused").textContent).toContain("menu.csv");
    fireEvent.click(screen.getByTestId("companion-paused-edit"));
    expect(screen.getByTestId("companion-quote-notice")).toBeTruthy();
    expect(screen.getByTestId("composer-paste-chip")).toBeTruthy();
    expect(screen.getByTestId("companion-paused").textContent).toContain("With file");
    view.unmount();

    // 2. CloudChatPage: quote clash + >8000 overflow swap on editPausedDraft
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-swap") {
          return {
            status: 200,
            body: {
              thread: { id: "cht-swap" },
              messages: [
                { id: "c1", from: "buddy", text: "Cloud reply one", at: iso(NOW - 60_000) },
                { id: "c2", from: "buddy", text: "Cloud reply two", at: iso(NOW - 30_000) },
              ],
              next: null,
            },
          };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async () => new Promise<CloudStreamReply>(() => {}),
    });
    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-swap"
        title="Swap chat"
        w={cloudReadsEn}
        s={phoneStrings()}
        manut="Manut"
        now={NOW}
        offline={null}
        keepWords={{ you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` }}
        reason="open"
        ended={vi.fn()}
      />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Cloud running" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    const cQuoteBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(cQuoteBtns[0]!);
    fireEvent.change(cBox, { target: { value: longB } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.click(cQuoteBtns[1]!);
    fireEvent.change(cBox, { target: { value: longC } });
    fireEvent.click(screen.getByTestId("cloud-chat-queued-edit"));

    expect(cBox.value).toBe(longC);
    expect(screen.getByTestId("cloud-chat-paused").textContent).toContain("Cloud reply one");
    fireEvent.click(screen.getByTestId("cloud-chat-paused-edit"));
    expect(cBox.value).toBe(longB);
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Cloud reply one");
    expect(screen.getByTestId("cloud-chat-paused").textContent).toContain("Cloud reply two");
  });

  it("persists >8000 and >20000-char drafts across unmount/remount as structured paused cards without truncation and preserves composer-only quote chips", async () => {
    // 1. ManutThread: three 8,000-char drafts (24,000 total > 20,000) survive unmount/remount with ZERO truncation and composer <= 8,000!
    const draftA = `A_START_${"a".repeat(7_984)}_A_END!!`;
    const draftB = `B_START_${"b".repeat(7_984)}_B_END!!`;
    const draftC = `C_START_${"c".repeat(7_984)}_C_END!!`;
    expect([...draftA].length).toBe(8_000);
    expect([...draftB].length).toBe(8_000);
    expect([...draftC].length).toBe(8_000);

    const { api, streams } = makeStreamingApi({ stopResult: { ok: true, delivered: true } });
    const view1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box1 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // Start draftA (8,000), queue draftB (8,000), type draftC (8,000), stop draftA with confirmed 0-char stop -> draftA & draftB are paused, draftC in composer
    fireEvent.change(box1, { target: { value: draftA } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.change(box1, { target: { value: draftB } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(box1, { target: { value: draftC } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      streams[0]!.finish({ kind: "stream_done", frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 } });
      await Promise.resolve();
    });
    expect(box1.value).toBe(draftC);
    expect(screen.getAllByTestId("companion-paused")).toHaveLength(2);

    // Unmount and remount -> composer holds exact 8,000-char draftC (<= 8,000), paused cards hold exact 8,000-char draftA & draftB!
    view1.unmount();
    const view2 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(box2.value).toBe(draftC);
    expect([...box2.value].length).toBeLessThanOrEqual(COMPANION_MESSAGE_MAX);
    const restoredCards = screen.getAllByTestId("companion-paused");
    expect(restoredCards).toHaveLength(2);
    // Swap first paused card (draftA) into composer to prove ZERO truncation (both start and end markers intact!)
    fireEvent.click(within(restoredCards[0]!).getByTestId("companion-paused-edit"));
    expect(box2.value).toBe(draftA);
    // Swap second paused card (draftB) into composer to prove ZERO truncation!
    const afterFirstSwap = screen.getAllByTestId("companion-paused");
    fireEvent.click(within(afterFirstSwap[1]!).getByTestId("companion-paused-edit"));
    expect(box2.value).toBe(draftB);
    view2.unmount();

    // 2. Composer-only quote chip persists across unmount/remount in ManutThread
    sessionStorage.clear();
    const viewQ1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    await screen.findByRole("textbox", { name: appEn.companion.messageLabel });
    fireEvent.click(screen.getByTestId("reply-quote"));
    expect(screen.getByTestId("composer-quote-chip")).toBeTruthy();
    viewQ1.unmount();

    const viewQ2 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    await screen.findByRole("textbox", { name: appEn.companion.messageLabel });
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Hi there. Here is the summary for today.");
    viewQ2.unmount();

    // 3. CloudChatPage: two 5,000-char drafts (10,000 > 8,000) survive unmount/remount with composer <= 8,000 and overflow paused card!
    sessionStorage.clear();
    const fiveB = `5B_${"b".repeat(4_994)}_5B`;
    const fiveC = `5C_${"c".repeat(4_994)}_5C`;
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-overflow") {
          return { status: 200, body: { thread: { id: "cht-overflow" }, messages: [], next: null } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async () => new Promise<CloudStreamReply>(() => {}),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cView1 = render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-overflow"
        title="Overflow persist"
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
    const cBox1 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox1, { target: { value: "Active" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    fireEvent.change(cBox1, { target: { value: fiveB } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.change(cBox1, { target: { value: fiveC } });
    cView1.unmount();

    render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-overflow"
        title="Overflow persist"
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
    const cBox2 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    expect(cBox2.value).toBe(fiveC);
    expect([...cBox2.value].length).toBeLessThanOrEqual(COMPANION_MESSAGE_MAX);
    expect(screen.getByTestId("cloud-chat-paused")).toBeTruthy();
    fireEvent.click(screen.getByTestId("cloud-chat-paused-edit"));
    expect(cBox2.value).toBe(fiveB);
  });

  it("absorbs Escape inside CharacterSheet while busy instead of falling through to stop an active stream", async () => {
    const { api, stops } = makeStreamingApi();
    const onSheetClose = vi.fn();
    render(
      <>
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live visible={true} onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />
        <CharacterSheet onClose={onSheetClose} onSave={() => new Promise(() => {})} />
      </>,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box, { target: { value: "Stream behind busy sheet" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Put CharacterSheet into busy=true by submitting Save with an unresolved promise.
    fireEvent.click(screen.getByTestId("mob-char-save"));
    // Pressing Escape while CharacterSheet is busy MUST neither close the busy sheet NOR fall through to stop the stream!
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onSheetClose).not.toHaveBeenCalled();
    expect(stops).toHaveLength(0);
  });

  it("syncs sessionStorage immediately on attachQuote and QuoteChip.onRemove so removed quotes never resurrect on remount (ManutThread & CloudChatPage)", async () => {
    // 1. ManutThread
    const companionScope = { person: WS_A.you!, workspace: WS_A.id };
    const { api } = makeStreamingApi();
    const v1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    await screen.findByRole("textbox", { name: appEn.companion.messageLabel });
    fireEvent.click(screen.getByTestId("reply-quote"));
    expect(readCompanionDraft(companionScope)?.quote).toContain("Hi there. Here is the summary for today.");
    v1.unmount();

    const v2 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    await screen.findByRole("textbox", { name: appEn.companion.messageLabel });
    expect(screen.getByTestId("composer-quote-chip")).toBeTruthy();
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    expect(readCompanionDraft(companionScope)).toBeNull();
    v2.unmount();

    const v3 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    await screen.findByRole("textbox", { name: appEn.companion.messageLabel });
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    v3.unmount();

    // 2. CloudChatPage
    sessionStorage.clear();
    const cloudScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-qsync` };
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-qsync") {
          return {
            status: 200,
            body: {
              thread: { id: "cht-qsync" },
              messages: [{ id: "m1", from: "buddy", text: "Cloud quote target", at: iso(NOW - 30_000) }],
              next: null,
            },
          };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async () => new Promise<CloudStreamReply>(() => {}),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cv1 = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-qsync" title="QSync" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    await screen.findByText("Cloud quote target");
    fireEvent.click(screen.getByTestId("reply-quote"));
    expect(readCompanionDraft(cloudScope)?.quote).toContain("Cloud quote target");
    cv1.unmount();

    const cv2 = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-qsync" title="QSync" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    await screen.findByLabelText(cloudReadsEn.replyLabel);
    expect(screen.getByTestId("composer-quote-chip")).toBeTruthy();
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    expect(readCompanionDraft(cloudScope)).toBeNull();
    cv2.unmount();

    const cv3 = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-qsync" title="QSync" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    await screen.findByLabelText(cloudReadsEn.replyLabel);
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    cv3.unmount();
  });

  it("never duplicates '> quote' on quote-only paused draft swap or remount (ManutThread & CloudChatPage)", async () => {
    // 1. ManutThread quote-only paused draft swap + remount
    const { api } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Quote one text", at: iso(NOW - 60_000) },
        { id: "m3", from: "buddy", text: "Quote two text", at: iso(NOW - 30_000) },
      ],
    });
    const mv1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const mBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(mBox, { target: { value: "Running" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    const quoteBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(quoteBtns[0]!);
    fireEvent.change(mBox, { target: { value: "Body one" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    // Composer holds Quote 2 with EMPTY typed text -> click Edit on queued item -> queued moves to paused;
    // then swap paused ("Body one" + Quote 1) with quote-only composer ("" + Quote 2)!
    fireEvent.click(quoteBtns[1]!);
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    fireEvent.click(screen.getByTestId("companion-paused-edit"));
    expect(mBox.value).toBe("Body one");
    const quoteOnlyPaused = screen.getByTestId("companion-paused");
    expect(quoteOnlyPaused.textContent).not.toContain("> Quote two text");

    // Swapping the quote-only paused card back into composer MUST keep textarea empty (NEVER "> Quote two text")!
    fireEvent.click(screen.getByTestId("companion-paused-edit"));
    expect(mBox.value).toBe("");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quote two text");

    // Swap back to make quote-only draft paused again -> unmount & remount -> swap in -> textarea STILL empty!
    fireEvent.click(screen.getByTestId("companion-paused-edit"));
    expect(mBox.value).toBe("Body one");
    mv1.unmount();

    const mv2 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const mBox2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.click(screen.getByTestId("companion-paused-edit"));
    expect(mBox2.value).toBe("");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quote two text");
    mv2.unmount();

    // 2. CloudChatPage quote-only paused draft swap + remount
    sessionStorage.clear();
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-qonly") {
          return {
            status: 200,
            body: {
              thread: { id: "cht-qonly" },
              messages: [
                { id: "c1", from: "buddy", text: "Cloud Q1", at: iso(NOW - 60_000) },
                { id: "c2", from: "buddy", text: "Cloud Q2", at: iso(NOW - 30_000) },
              ],
              next: null,
            },
          };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async () => new Promise<CloudStreamReply>(() => {}),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cv1 = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-qonly" title="QOnly" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Cloud running" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    const cQuoteBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(cQuoteBtns[0]!);
    fireEvent.change(cBox, { target: { value: "Cloud body" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.click(cQuoteBtns[1]!);
    fireEvent.click(screen.getByTestId("cloud-chat-queued-edit"));
    fireEvent.click(screen.getByTestId("cloud-chat-paused-edit"));
    expect(cBox.value).toBe("Cloud body");
    expect(screen.getByTestId("cloud-chat-paused").textContent).not.toContain("> Cloud Q2");
    cv1.unmount();

    const cv2 = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-qonly" title="QOnly" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const cBox2 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.click(screen.getByTestId("cloud-chat-paused-edit"));
    expect(cBox2.value).toBe("");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Cloud Q2");
    cv2.unmount();
  });

  it("preserves paused[] in sessionStorage across definite refusal and committed send without leaking already-sent text in ManutThread", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    const { api, streams } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Reply alpha", at: iso(NOW - 60_000) },
        { id: "m3", from: "buddy", text: "Reply beta", at: iso(NOW - 30_000) },
      ],
    });
    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // Create a paused card ("Paused P") via quote clash, then finish Turn 1 cleanly.
    fireEvent.change(box, { target: { value: "Turn 1" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    const qBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(qBtns[0]!);
    fireEvent.change(box, { target: { value: "Paused P" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.click(qBtns[1]!);
    fireEvent.change(box, { target: { value: "Next send" } });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    expect(screen.getByTestId("companion-paused").textContent).toContain("Paused P");

    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m4", from: "owner", text: "Turn 1", at: iso(NOW) },
          answer: { id: "m5", from: "buddy", text: "Done 1", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });

    // Clear composer quote, send "Refuse me" while "Paused P" is paused -> in-flight storage keeps surviving paused[] + unconfirmed WITHOUT putting "Refuse me" in unsent text!
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box, { target: { value: "Refuse me" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      paused: [{ text: "Paused P", quote: "Reply alpha" }],
      unconfirmed: { text: "Refuse me" },
    });

    await act(async () => {
      streams[1]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    const afterRefusal = readCompanionDraft(scope);
    expect(afterRefusal?.text).toBe("Refuse me");
    expect(afterRefusal?.paused).toEqual([{ text: "Paused P", quote: "Reply alpha" }]);

    // Now send "Commit me" while "Paused P" is still paused -> on committed done, sessionStorage MUST clear "Commit me" while keeping paused[]!
    fireEvent.change(box, { target: { value: "Commit me" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[2]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m6", from: "owner", text: "Commit me", at: iso(NOW + 100) },
          answer: { id: "m7", from: "buddy", text: "Done 2", at: iso(NOW + 150) },
          costSatang: 1,
        },
      });
    });
    const afterCommit = readCompanionDraft(scope);
    expect(afterCommit?.text).toBe("");
    expect(afterCommit?.paused).toEqual([{ text: "Paused P", quote: "Reply alpha" }]);
  });

  it("preserves a mid-turn quote in sessionStorage across commit, dropped, offline, and definite refusal without mixing refused text (ManutThread)", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    let nextReadMessages: TestMessage[] = [
      { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
      { id: "m2", from: "buddy", text: "Mid-turn quote source", at: iso(NOW - 60_000) },
    ];
    const { api, streams } = makeStreamingApi({
      initialMessages: nextReadMessages,
      onThreadRead: () => nextReadMessages,
    });

    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 1. Commit path: send Turn 1, attach mid-turn quote (empty textarea), Turn 1 commits -> quote MUST survive in sessionStorage!
    fireEvent.change(box, { target: { value: "Turn 1 commit" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.click(screen.getByTestId("reply-quote"));
    expect(readCompanionDraft(scope)?.quote).toContain("Mid-turn quote source");
    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m3", from: "owner", text: "Turn 1 commit", at: iso(NOW) },
          answer: { id: "m4", from: "buddy", text: "Committed 1", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    expect(readCompanionDraft(scope)).toEqual({ text: "", quote: "Mid-turn quote source" });

    // Clear quote, then test 2. Dropped -> landed path with mid-turn quote!
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box, { target: { value: "Turn 2 drop" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    nextReadMessages = [
      ...nextReadMessages,
      { id: "m3", from: "owner", text: "Turn 1 commit", at: iso(NOW) },
      { id: "m4", from: "buddy", text: "Committed 1", at: iso(NOW + 50) },
      { id: "m5", from: "owner", text: "Turn 2 drop", at: iso(NOW + 100) },
      { id: "m6", from: "buddy", text: "Landed 2", at: iso(NOW + 150) },
    ];
    await act(async () => {
      streams[1]!.finish({ kind: "stream_dropped" });
    });
    await screen.findByText("Landed 2");
    expect(readCompanionDraft(scope)).toEqual({ text: "", quote: "Mid-turn quote source" });

    // Clear quote, then test 3. Non-dropped offline path with mid-turn quote!
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box, { target: { value: "Turn 3 offline" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    await act(async () => {
      streams[2]!.finish({ kind: "json", status: 503, body: { error: "chat_unavailable", callId: "call-1" } });
    });
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      quote: "Mid-turn quote source",
      unconfirmed: { text: "Turn 3 offline" },
    });

    // Clear quote, then test 4. Definite refusal (429) while a mid-turn quote is attached -> refused text MUST NOT mix into composer or sessionStorage!
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box, { target: { value: "Turn 4 refused" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    await act(async () => {
      streams[3]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("");
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      quote: "Mid-turn quote source",
      unconfirmed: { text: "Turn 3 offline" },
    });
  });

  it("strips sent turn text while preserving paused[] across dropped, landed reconcile, and offline failures (ManutThread)", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    let serverMessages: TestMessage[] = [
      { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
      { id: "m2", from: "buddy", text: "Reply one", at: iso(NOW - 60_000) },
      { id: "m3", from: "buddy", text: "Reply two", at: iso(NOW - 30_000) },
    ];
    let resolveReconcile: (() => void) | null = null;
    let threadReadCount = 0;
    const { api, streams } = makeStreamingApi({
      initialMessages: serverMessages,
      onThreadRead: async () => {
        threadReadCount += 1;
        if (threadReadCount === 2) {
          await new Promise<void>((r) => {
            resolveReconcile = r;
          });
        }
        return {
          status: 200,
          body: { thread: { id: "cht-1", segment: 1 }, messages: serverMessages, next: null },
        };
      },
    });

    render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // Create paused card ("Keep paused") via quote clash, then finish setup turn cleanly.
    fireEvent.change(box, { target: { value: "Setup turn" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    const qBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(qBtns[0]!);
    fireEvent.change(box, { target: { value: "Keep paused" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.click(qBtns[1]!);
    fireEvent.change(box, { target: { value: "Draft clear" } });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m4", from: "owner", text: "Setup turn", at: iso(NOW) },
          answer: { id: "m5", from: "buddy", text: "Setup done", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box, { target: { value: "" } });

    // 1. Send "Drop me" while paused[] is non-empty -> clears sent "Drop me" from unsent text (kept only in unconfirmed while in flight) while keeping paused[]!
    fireEvent.change(box, { target: { value: "Drop me" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      paused: [{ text: "Keep paused", quote: "Reply one" }],
      unconfirmed: { text: "Drop me" },
    });

    await act(async () => {
      streams[1]!.finish({ kind: "stream_dropped" });
    });
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      paused: [{ text: "Keep paused", quote: "Reply one" }],
      unconfirmed: { text: "Drop me" },
    });

    // 2. Reconcile resolves as landed -> text stays "", unconfirmed drops silently, and paused[] stays preserved!
    serverMessages = [
      ...serverMessages,
      { id: "m4", from: "owner", text: "Setup turn", at: iso(NOW) },
      { id: "m5", from: "buddy", text: "Setup done", at: iso(NOW + 50) },
      { id: "m6", from: "owner", text: "Drop me", at: iso(NOW + 100) },
      { id: "m7", from: "buddy", text: "Dropped answer landed", at: iso(NOW + 150) },
    ];
    await act(async () => {
      resolveReconcile?.();
    });
    await screen.findByText("Dropped answer landed");
    expect(readCompanionDraft(scope)).toEqual({ text: "", paused: [{ text: "Keep paused", quote: "Reply one" }] });

    // 3. Send "Offline me" while paused[] is non-empty -> unsent text stays "", paused[] stays preserved, and unconfirmed stays tracked until reconciled!
    fireEvent.change(box, { target: { value: "Offline me" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      paused: [{ text: "Keep paused", quote: "Reply one" }],
      unconfirmed: { text: "Offline me" },
    });
    await act(async () => {
      streams[2]!.finish({ kind: "json", status: 503, body: { error: "chat_unavailable", callId: "call-2" } });
    });
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      paused: [{ text: "Keep paused", quote: "Reply one" }],
      unconfirmed: { text: "Offline me" },
    });
  });

  it("never resurrects mid-turn removed quotes or paused cards during an in-flight send on unmount/remount (ManutThread)", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    const { api, streams } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Removable quote", at: iso(NOW - 60_000) },
        { id: "m3", from: "buddy", text: "Second reply", at: iso(NOW - 30_000) },
      ],
    });

    // (a) Mid-turn attachQuote -> remove QuoteChip while Turn 1 is still in flight -> unmount & remount -> quote does NOT resurrect!
    const v1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box1 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box1, { target: { value: "In flight 1" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    expect(readCompanionDraft(scope)?.quote).toContain("Removable quote");
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    expect(readCompanionDraft(scope)?.quote).toBeUndefined();
    expect(readCompanionDraft(scope)?.text).toBe("");
    expect(readCompanionDraft(scope)?.unconfirmed?.text).toBe("In flight 1");
    v1.unmount();

    const v2 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    // Already-sent "In flight 1" must NOT come back into the composer immediately on mid-answer reload.
    expect(box2.value).toBe("");

    // (b) Create a paused card, finish Turn 2, start Turn 3 from composer, then click remove on the LAST paused card while Turn 3 is in flight!
    fireEvent.change(box2, { target: { value: "Turn 2" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    const qBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(qBtns[0]!);
    fireEvent.change(box2, { target: { value: "Paused to delete" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.click(qBtns[1]!);
    fireEvent.change(box2, { target: { value: "Hold" } });
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    await act(async () => {
      streams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m4", from: "owner", text: "Turn 2", at: iso(NOW) },
          answer: { id: "m5", from: "buddy", text: "Done", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box2, { target: { value: "In flight 3" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      paused: [{ text: "Paused to delete", quote: "Removable quote" }],
      unconfirmed: { text: "In flight 3" },
    });
    fireEvent.click(screen.getByTestId("companion-paused-remove"));
    expect(readCompanionDraft(scope)?.paused).toBeUndefined();
    expect(readCompanionDraft(scope)?.text).toBe("");
    expect(readCompanionDraft(scope)?.unconfirmed?.text).toBe("In flight 3");
    v2.unmount();

    const v3 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    await screen.findByRole("textbox", { name: appEn.companion.messageLabel });
    expect(screen.queryByTestId("companion-paused")).toBeNull();
    v3.unmount();
  });

  it("handles Thai >60 code-point quotes cleanly without '> ' duplication across paused storage, queued dispatch, Try again, and CloudChatPage buffered send", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    // 59 Thai characters + 1 surrogate-pair emoji (code point #60) + trailing Thai tail (>60 code points total).
    const thaiQuote = `${"ก".repeat(59)}🎉สรุปยอดขายวันนี้ทั้งหมดเรียบร้อย`;
    const { api, streams } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "สวัสดี", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: thaiQuote, at: iso(NOW - 60_000) },
        { id: "m3", from: "buddy", text: "ข้อความที่สอง", at: iso(NOW - 30_000) },
      ],
    });
    const v1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 1. Start Turn 1, queue "Body two" + Quote 2, attach Thai Quote 1 to empty composer, click Edit on queued -> paused,
    // then swap paused ("Body two" + Quote 2) with empty composer + Thai Quote 1 so the paused card is quote-only!
    fireEvent.change(box, { target: { value: "Turn A" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    const qBtns = screen.getAllByTestId("reply-quote");
    fireEvent.click(qBtns[1]!);
    fireEvent.change(box, { target: { value: "Body two" } });
    fireEvent.click(screen.getByTestId("chat-send"));
    fireEvent.click(qBtns[0]!);
    fireEvent.click(screen.getByTestId("companion-queued-edit"));
    fireEvent.click(screen.getByTestId("companion-paused-edit"));

    // Assert paused card preview sliced cleanly by code points (includes intact 🎉, no lone surrogate, no `"> "` prefix)
    // AND assert `readCompanionDraft(scope)?.paused` directly BEFORE remount!
    const pausedEl = screen.getByTestId("companion-paused");
    expect(pausedEl.textContent).toContain(`${"ก".repeat(59)}🎉`);
    expect(pausedEl.textContent).not.toContain("> ก");
    expect(readCompanionDraft(scope)?.paused).toEqual([{ text: "", quote: thaiQuote }]);

    // 2. Test quote + long-paste (`rawTyped === ""`) queued auto-dispatch (`dispatchQueuedIfClean`) & Stop + Try again -> single `"> "` prefix!
    fireEvent.click(screen.getByTestId("companion-paused-remove"));
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.click(qBtns[0]!);
    const longPaste = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}: ${"x".repeat(55)}`).join("\n");
    fireEvent.paste(box, { clipboardData: { getData: (t: string) => (t === "text/plain" ? longPaste : "") } });
    await screen.findByTestId("composer-paste-chip");
    fireEvent.click(screen.getByTestId("chat-send"));
    await act(async () => {
      streams[0]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m4", from: "owner", text: "Turn A", at: iso(NOW) },
          answer: { id: "m5", from: "buddy", text: "Done A", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    await waitFor(() => expect(streams.length).toBe(2));
    expect(streams[1]!.text).toBe(`> ${thaiQuote}`);
    expect(streams[1]!.file?.text).toBe(longPaste);

    await act(async () => {
      streams[1]!.emitStart({ requestId: "req-thai-2", seenAt: iso(NOW + 60), model: "alpha-4" });
      streams[1]!.emitDelta("Partial");
    });
    fireEvent.click(screen.getByTestId("phone-stop"));
    await act(async () => {
      streams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "stopped",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m6", from: "owner", text: `> ${thaiQuote}`, at: iso(NOW + 70) },
          answer: { id: "m7", from: "buddy", text: "Partial", at: iso(NOW + 80), stopReason: "stopped" },
          costSatang: 1,
        },
      });
    });
    fireEvent.click(await screen.findByTestId("companion-try-again"));
    await waitFor(() => expect(streams.length).toBe(3));
    expect(streams[2]!.text).toBe(`> ${thaiQuote}`);
    expect(streams[2]!.file?.text).toBe(longPaste);
    v1.unmount();

    // 3. CloudChatPage: buffered send with existing paused[] in sessionStorage MUST sync cleared quote while keeping paused[]
    // (both on unknown/reconcile error where Composer does not clear text AND on trusted commit)!
    sessionStorage.clear();
    const cloudScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-buf` };
    writeCompanionDraft(cloudScope, {
      text: "",
      quote: thaiQuote,
      paused: [{ text: "Saved paused", quote: "Prior quote" }],
    });
    let postAttempt = 0;
    const bufferedClient = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-buf") {
          return {
            status: 200,
            body: {
              thread: { id: "cht-buf" },
              messages: [{ id: "b1", from: "buddy", text: thaiQuote, at: iso(NOW - 30_000) }],
              next: null,
            },
          };
        }
        if (r.path === "/v1/web/chat/messages") {
          postAttempt += 1;
          if (postAttempt === 1) {
            return { status: 503, body: { error: "chat_unavailable" } };
          }
          return {
            status: 200,
            body: {
              thread: { id: "cht-buf" },
              message: { id: "b2", from: "owner", text: "Check", at: iso(NOW) },
              answer: { id: "b3", from: "buddy", text: "Checked", at: iso(NOW + 10) },
            },
          };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cv = render(
      <CloudChatPage client={bufferedClient} workspace={WS_A} thread="cht-buf" title="Buf" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Check" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await waitFor(() => expect(postAttempt).toBe(1));
    await waitFor(() =>
      expect(readCompanionDraft(cloudScope)).toEqual({
        text: "",
        paused: [{ text: "Saved paused", quote: "Prior quote" }],
        unconfirmed: { text: "Check", quote: thaiQuote, knownIds: ["b1"] },
      }),
    );
    // Second buffered send commits cleanly -> text cleared, paused[] stays persisted!
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await screen.findByText("Checked");
    await waitFor(() =>
      expect(readCompanionDraft(cloudScope)).toEqual({
        text: "",
        paused: [{ text: "Saved paused", quote: "Prior quote" }],
      }),
    );
    cv.unmount();
  });

  it("checks frame.error BEFORE uncommitted stopped in both sendToCompanionStream and replyToTaskStream (routing chat_unavailable to unknown dropped reconcile)", async () => {
    // 1. sendToCompanionStream: uncommitted stopped WITH error: "chat_unavailable" -> dropped unknown outcome;
    // uncommitted stopped WITHOUT error -> clean uncommitted stop.
    const { api, streams } = makeStreamingApi();
    const opened = await openCompanion(api, WS_A.id);
    if (!opened.ok) throw new Error("expected openCompanion ok");

    const errPromise = sendToCompanionStream(api, WS_A.id, "Stop with commit failure", opened.value, { requestId: "req-stop-err-123456" });
    streams[0]!.finish({
      kind: "stream_done",
      frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0, error: "chat_unavailable" },
    });
    const errRes = await errPromise;
    expect(errRes).toEqual({ ok: false, why: "offline", dropped: true });

    const cleanPromise = sendToCompanionStream(api, WS_A.id, "Clean 0-char stop", opened.value, { requestId: "req-stop-clean-1234" });
    streams[1]!.finish({
      kind: "stream_done",
      frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 },
    });
    const cleanRes = await cleanPromise;
    expect(cleanRes.ok).toBe(true);
    if (cleanRes.ok) {
      expect(cleanRes.value.outcome).toBe("stopped");
      expect(cleanRes.value.committed).toBe(false);
    }

    // 2. replyToTaskStream: uncommitted stopped WITH error: "chat_unavailable" -> dropped unknown outcome;
    // uncommitted stopped WITHOUT error -> clean uncommitted stop.
    let callIdx = 0;
    const client = cloudClient({
      send: async () => ({ status: 200, body: {} }),
      forget: async () => true,
      sendStream: async (): Promise<CloudStreamReply> => {
        callIdx += 1;
        if (callIdx === 1) {
          return {
            kind: "stream_done",
            frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0, error: "chat_unavailable" },
          };
        }
        return {
          kind: "stream_done",
          frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 },
        };
      },
    });
    const taskErr = await replyToTaskStream(client, WS_A.id, "cht-stop-err", "Task stop fail", { requestId: "req-tstop-err-1234" });
    expect(taskErr).toEqual({ ok: false, kind: "unknown", dropped: true });

    const taskClean = await replyToTaskStream(client, WS_A.id, "cht-stop-err", "Task stop clean", { requestId: "req-tstop-ok-12345" });
    expect(taskClean).toEqual({ ok: true, written: [], thread: "cht-stop-err", outcome: "stopped", committed: false });
  });

  it("confirms the stopped exchange exists in refreshed history before sending Continue on uncommitted partials (ManutThread & CloudChatPage)", async () => {
    // 1. ManutThread: stale history (no stopped exchange yet) keeps partial visible and sends ZERO continuePrompt;
    // once refreshed history contains the stopped exchange, clears partial and sends continuePrompt!
    let companionSaved = false;
    const { api, streams } = makeStreamingApi({
      stopResult: { ok: true, delivered: false },
      onThreadRead: () =>
        companionSaved
          ? [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000) },
              { id: "m3", from: "owner", text: "Explain quarterly plan", at: iso(NOW) },
              { id: "m4", from: "buddy", text: "First half saved.", at: iso(NOW + 50), stopReason: "stopped" },
            ]
          : [
              { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000) },
            ],
    });
    const mv = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const mBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(mBox, { target: { value: "Explain quarterly plan" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    act(() => {
      streams[0]!.emitStart();
      streams[0]!.emitDelta("First half local");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("First half local"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("companion-partial").textContent).toContain("First half local");

    // Re-read returns stale history without stopped exchange -> partial stays visible, Continue stays enabled, ZERO continuePrompt sent!
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-continue"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(api.sendStream).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("companion-partial").textContent).toContain("First half local");
    expect(screen.getByTestId<HTMLButtonElement>("companion-continue").disabled).toBe(false);

    // Server now has the stopped exchange -> clicking Continue clears partial and sends continuePrompt!
    companionSaved = true;
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-continue"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(api.sendStream).toHaveBeenCalledTimes(2));
    expect(streams[1]!.text).toBe(LIVE_ANSWERS_WORDS.en.continuePrompt);
    expect(screen.getByText("First half saved.")).toBeTruthy();
    mv.unmount();

    // 2. CloudChatPage: same guarantee — stale history keeps partial & sends ZERO continuePrompt; confirmed history sends continuePrompt!
    let cloudSaved = false;
    const cloudStreams: Array<{ text: string; emitStart: () => void; emitDelta: (t: string) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-cont-check") {
          return {
            status: 200,
            body: {
              thread: { id: "cht-cont-check" },
              messages: cloudSaved
                ? [
                    { id: "c1", from: "buddy", text: "Existing note", at: iso(NOW - 60_000) },
                    { id: "c2", from: "owner", text: "Cloud stop question", at: iso(NOW) },
                    { id: "c3", from: "buddy", text: "Cloud partial saved", at: iso(NOW + 50), stopReason: "stopped" },
                  ]
                : [{ id: "c1", from: "buddy", text: "Existing note", at: iso(NOW - 60_000) }],
              next: null,
            },
          };
        }
        if (r.path === "/v1/web/chat/stop") {
          return { status: 200, body: { ok: true, delivered: false } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          cloudStreams.push({
            text: (req.body as { text?: string }).text ?? "",
            emitStart: () => req.onStart?.({ type: "start", requestId: req.requestId, model: "alpha-4", seenAt: iso(NOW) }),
            emitDelta: (t) => req.onDelta?.(t),
          });
        }),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cv = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-cont-check" title="ContCheck" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Cloud stop question" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    act(() => {
      cloudStreams[0]!.emitStart();
      cloudStreams[0]!.emitDelta("Cloud local partial");
    });
    await waitFor(() => expect(screen.getByTestId("cloud-chat-streaming").textContent).toContain("Cloud local partial"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("cloud-chat-partial").textContent).toContain("Cloud local partial");

    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cloudStreams).toHaveLength(1);
    expect(screen.getByTestId("cloud-chat-partial").textContent).toContain("Cloud local partial");
    expect(screen.getByTestId<HTMLButtonElement>("cloud-chat-continue").disabled).toBe(false);

    cloudSaved = true;
    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(cloudStreams).toHaveLength(2));
    expect(cloudStreams[1]!.text).toBe(LIVE_ANSWERS_WORDS.en.continuePrompt);
    expect(screen.getByText("Cloud partial saved")).toBeTruthy();
    cv.unmount();
  });

  it("routes aborted 0-char Stop (and post-Stop chat_unavailable) to unknown-outcome reconciliation instead of restoring to composer in ManutThread & CloudChatPage", async () => {
    // 1. ManutThread: aborted 0-char Stop with paused[] present strips unconfirmed turn text from sessionStorage,
    // keeps paused[], keeps outgoing text visible, and reconciles cleanly when server saved!
    sessionStorage.clear();
    const mScope = { person: WS_A.you!, workspace: WS_A.id };
    writeCompanionDraft(mScope, { text: "", paused: [{ text: "Keep this paused" }] });
    let mSaved = false;
    let resolveMReconcile: (() => void) | null = null;
    let mReads = 0;
    const { api, streams } = makeStreamingApi({
      stopResult: { ok: true, delivered: false },
      onThreadRead: async () => {
        mReads += 1;
        if (mReads === 2) {
          await new Promise<void>((r) => {
            resolveMReconcile = r;
          });
        }
        return {
          status: 200,
          body: {
            thread: { id: "cht-1", segment: 1 },
            messages: mSaved
              ? [
                  { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
                  { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000) },
                  { id: "m3", from: "owner", text: "Aborted 0-char msg", at: iso(NOW) },
                  { id: "m4", from: "buddy", text: "Masked output landed on server.", at: iso(NOW + 50), stopReason: "stopped" },
                ]
              : [
                  { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
                  { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000) },
                ],
            next: null,
          },
        };
      },
    });
    const mv = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const mBox = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(mBox, { target: { value: "Aborted 0-char msg" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
      await Promise.resolve();
    });
    // MUST NOT restore to composer; MUST keep outgoing words visible, show checkingSaved, keep paused[], and retain unconfirmed until reconciled!
    expect(mBox.value).toBe("");
    expect(screen.getByTestId("companion-outgoing").textContent).toContain("Aborted 0-char msg");
    expect(screen.getByTestId("companion-checking-saved")).toBeTruthy();
    expect(readCompanionDraft(mScope)).toMatchObject({
      text: "",
      paused: [{ text: "Keep this paused" }],
      unconfirmed: { text: "Aborted 0-char msg" },
    });

    mSaved = true;
    await act(async () => {
      resolveMReconcile?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByText("Masked output landed on server.")).toBeTruthy();
    expect(screen.queryByTestId("companion-outgoing")).toBeNull();
    expect(readCompanionDraft(mScope)).toEqual({ text: "", paused: [{ text: "Keep this paused" }] });
    expect(api.sendStream).toHaveBeenCalledTimes(1);

    // Post-Stop server `done` with `error: "chat_unavailable"` ALSO enters unknown-outcome reconciliation (never restores to composer or shows Try again)!
    fireEvent.change(mBox, { target: { value: "Stop commit fail msg" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    act(() => {
      streams[1]!.emitStart();
      streams[1]!.emitDelta("Halfway text");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("Halfway text"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      streams[1]!.finish({
        kind: "stream_done",
        frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0, error: "chat_unavailable" },
      });
      await Promise.resolve();
    });
    expect(mBox.value).toBe("");
    expect(screen.queryByTestId("companion-stopped-bar")).toBeNull();
    expect(screen.getByTestId("companion-outgoing").textContent).toContain("Stop commit fail msg");
    mv.unmount();

    // 2. CloudChatPage: aborted 0-char Stop enters unknown-outcome reconciliation (no blind restore) and reconciles cleanly;
    // confirmed `stream_done` (`outcome: "stopped", committed: false`, no error) DOES restore into composer!
    sessionStorage.clear();
    const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-ab0` };
    writeCompanionDraft(cScope, { text: "", paused: [{ text: "Cloud paused item" }] });
    let cSaved = false;
    let resolveCReconcile: (() => void) | null = null;
    let cReads = 0;
    const cloudStreams: Array<{ finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-ab0") {
          cReads += 1;
          if (cReads === 2) {
            await new Promise<void>((res) => {
              resolveCReconcile = res;
            });
          }
          return {
            status: 200,
            body: {
              thread: { id: "cht-ab0" },
              messages: cSaved
                ? [
                    { id: "c1", from: "owner", text: "Cloud aborted 0-char", at: iso(NOW) },
                    { id: "c2", from: "buddy", text: "Cloud saved after abort.", at: iso(NOW + 50), stopReason: "stopped" },
                  ]
                : [],
              next: null,
            },
          };
        }
        if (r.path === "/v1/web/chat/stop") {
          return { status: 200, body: { ok: true, delivered: cloudStreams.length === 2 } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          cloudStreams.push({ finish: resolve });
        }),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cv = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-ab0" title="AbortZero" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Cloud aborted 0-char" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cBox.value).toBe("");
    expect(screen.getByTestId("cloud-chat-outgoing").textContent).toContain("Cloud aborted 0-char");
    expect(screen.getByTestId("cloud-chat-receipt").textContent).toBe(LIVE_ANSWERS_WORDS.en.checkingSaved);
    expect(readCompanionDraft(cScope)).toMatchObject({
      text: "",
      paused: [{ text: "Cloud paused item" }],
      unconfirmed: { text: "Cloud aborted 0-char" },
    });

    cSaved = true;
    await act(async () => {
      resolveCReconcile?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByText("Cloud saved after abort.")).toBeTruthy();
    expect(screen.queryByTestId("cloud-chat-outgoing")).toBeNull();
    expect(readCompanionDraft(cScope)).toEqual({ text: "", paused: [{ text: "Cloud paused item" }] });
    expect(cloudStreams).toHaveLength(1);

    // Contrast: confirmed `stream_done` (`outcome: "stopped", committed: false`, NO error) restores into CloudChatPage composer cleanly!
    fireEvent.change(cBox, { target: { value: "Cloud confirmed 0-char" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      cloudStreams[1]!.finish({
        kind: "stream_done",
        frame: { type: "done", outcome: "stopped", committed: false, model: "alpha-4", costSatang: 0 },
      });
      await Promise.resolve();
    });
    expect(cBox.value).toBe("Cloud confirmed 0-char");
    expect(screen.queryByTestId("cloud-chat-outgoing")).toBeNull();
    cv.unmount();
  });

  it("releases CloudChatPage inFlightToken during pending unknown-outcome reconcile so a fresh message sends immediately and ignores late stale reconcile overwrites", async () => {
    let resolveSlowReconcile: ((reply: CloudReply) => void) | null = null;
    let threadReadCount = 0;
    const cloudStreams: Array<{ text: string; finish: (r: CloudStreamReply) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-race") {
          threadReadCount += 1;
          if (threadReadCount === 1) {
            return {
              status: 200,
              body: {
                thread: { id: "cht-race" },
                messages: [{ id: "m0", from: "buddy", text: "Older history", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          // Slow reconcile GET for Turn 1 — stays pending while user sends Turn 2!
          return new Promise<CloudReply>((resolve) => {
            resolveSlowReconcile = resolve;
          });
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          cloudStreams.push({ text: (req.body as { text?: string }).text ?? "", finish: resolve });
        }),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cv = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-race" title="Race" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);

    // 1. Turn 1 drops -> enters unknown-outcome reconcile (slow GET stays pending).
    fireEvent.change(cBox, { target: { value: "Turn 1 dropped" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      cloudStreams[0]!.finish({ kind: "stream_dropped" });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(threadReadCount).toBe(2);
    expect(screen.getByTestId("cloud-chat-receipt").textContent).toBe(LIVE_ANSWERS_WORDS.en.checkingSaved);

    // 2. While slow reconcile GET is STILL pending, user submits Turn 2 -> MUST send immediately (NOT stranded in queuedFollowUp)!
    fireEvent.change(cBox, { target: { value: "Turn 2 fresh" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    expect(cloudStreams).toHaveLength(2);
    expect(cloudStreams[1]!.text).toBe("Turn 2 fresh");
    expect(screen.queryByTestId("cloud-chat-queued")).toBeNull();
    expect(cBox.disabled).toBe(false);

    // 3. Turn 2 commits cleanly -> newer committed answer is shown.
    await act(async () => {
      cloudStreams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-race" },
          message: { id: "m2", from: "owner", text: "Turn 2 fresh", at: iso(NOW + 100) },
          answer: { id: "m3", from: "buddy", text: "Fresh committed answer", at: iso(NOW + 200) },
          costSatang: 1,
        },
      });
    });
    expect(await screen.findByText("Fresh committed answer")).toBeTruthy();

    // 4. Turn 1's older slow reconcile GET finally resolves with stale history -> MUST NOT overwrite Turn 2's committed messages!
    await act(async () => {
      resolveSlowReconcile?.({
        status: 200,
        body: {
          thread: { id: "cht-race" },
          messages: [{ id: "m0", from: "buddy", text: "Older history", at: iso(NOW - 60_000) }],
          next: null,
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("Fresh committed answer")).toBeTruthy();
    cv.unmount();
  });

  it("clears restored Try again draft from composer and sessionStorage when retried stream drops or aborts mid-stop in ManutThread", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    writeCompanionDraft(scope, { text: "", paused: [{ text: "Keep paused card" }] });
    let serverMessages: TestMessage[] = [
      { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
      { id: "m2", from: "buddy", text: "Hi there.", at: iso(NOW - 60_000) },
    ];
    let resolveReconcile: (() => void) | null = null;
    let reads = 0;
    const { api, streams } = makeStreamingApi({
      stopResult: { ok: true, delivered: false },
      initialMessages: serverMessages,
      onThreadRead: async () => {
        reads += 1;
        if (reads === 2) {
          await new Promise<void>((r) => {
            resolveReconcile = r;
          });
        }
        return {
          status: 200,
          body: { thread: { id: "cht-1", segment: 1 }, messages: serverMessages, next: null },
        };
      },
    });
    const mv = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 1. Definite refusal (429) restores "Retry dropped msg" to composer + sessionStorage alongside paused[].
    fireEvent.change(box, { target: { value: "Retry dropped msg" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("Retry dropped msg");
    expect(readCompanionDraft(scope)).toEqual({ text: "Retry dropped msg", paused: [{ text: "Keep paused card" }] });

    // 2. Click Try again on the failed row -> retried stream drops -> composer clears "Retry dropped msg", paused[] stays intact, and unconfirmed stays until reconciled!
    fireEvent.click(await screen.findByTestId("companion-again"));
    await act(async () => {
      streams[1]!.finish({ kind: "stream_dropped" });
      await Promise.resolve();
    });
    expect(box.value).toBe("");
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      paused: [{ text: "Keep paused card" }],
      unconfirmed: { text: "Retry dropped msg" },
    });

    // 3. Reconcile lands -> composer stays "" and sessionStorage keeps paused[] without "Retry dropped msg"!
    serverMessages = [
      ...serverMessages,
      { id: "m3", from: "owner", text: "Retry dropped msg", at: iso(NOW) },
      { id: "m4", from: "buddy", text: "Retried answer landed.", at: iso(NOW + 50) },
    ];
    await act(async () => {
      resolveReconcile?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByText("Retried answer landed.")).toBeTruthy();
    expect(box.value).toBe("");
    expect(readCompanionDraft(scope)).toEqual({ text: "", paused: [{ text: "Keep paused card" }] });

    // 4. Same check for partial aborted Stop after Try again: definite refusal restores "Retry partial msg" -> Try again -> partial delta -> aborted Stop -> composer & sessionStorage clear "Retry partial msg"!
    fireEvent.change(box, { target: { value: "Retry partial msg" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[2]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("Retry partial msg");
    fireEvent.click(await screen.findByTestId("companion-again"));
    act(() => {
      streams[3]!.emitStart();
      streams[3]!.emitDelta("Partial from retry");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("Partial from retry"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(box.value).toBe("");
    expect(readCompanionDraft(scope)).toEqual({ text: "", paused: [{ text: "Keep paused card" }] });
    mv.unmount();
  });

  it("clears unchanged restored retry draft immediately on Try again start across quoted (commit, drop, re-refusal) and unquoted retries while preserving paused reattachNote (ManutThread)", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    let serverMessages: TestMessage[] = [
      { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
      { id: "m2", from: "buddy", text: "Source reply for quoting", at: iso(NOW - 60_000) },
    ];
    let resolveDropReconcile: (() => void) | null = null;
    let threadReads = 0;
    const { api, streams } = makeStreamingApi({
      initialMessages: serverMessages,
      onThreadRead: async () => {
        threadReads += 1;
        if (threadReads === 2) {
          await new Promise<void>((r) => {
            resolveDropReconcile = r;
          });
        }
        return {
          status: 200,
          body: { thread: { id: "cht-1", segment: 1 }, messages: serverMessages, next: null },
        };
      },
    });
    const mv = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 1. Quoted retry that SUCCEEDS: clears box + quote chip IMMEDIATELY on Try again start, keeps sessionStorage snapshot in flight, clears both on commit.
    fireEvent.click(screen.getByTestId("reply-quote"));
    fireEvent.change(box, { target: { value: "Quoted question 1" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("Quoted question 1");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Source reply for quoting");

    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(streams[1]!.text).toBe("> Source reply for quoting\n\nQuoted question 1");
    // IMMEDIATELY empty in composer & unsent draft while retry is in flight (tracked only in unconfirmed until settled!).
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Quoted question 1", quote: "Source reply for quoting" },
    });

    await act(async () => {
      streams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m3", from: "owner", text: "> Source reply for quoting\n\nQuoted question 1", at: iso(NOW) },
          answer: { id: "m4", from: "buddy", text: "Quoted answer 1", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toBeNull();

    // 2. Quoted retry that is DROPPED: empty during flight, empty after drop & landed, nothing left in sessionStorage!
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    fireEvent.change(box, { target: { value: "Quoted drop 2" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[2]!.finish({ kind: "json", status: 503, body: { error: "unavailable" } });
    });
    expect(box.value).toBe("Quoted drop 2");
    expect(screen.getByTestId("composer-quote-chip")).toBeTruthy();

    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    await act(async () => {
      streams[3]!.finish({ kind: "stream_dropped" });
      await Promise.resolve();
    });
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Quoted drop 2", quote: "Source reply for quoting" },
    });

    serverMessages = [
      ...serverMessages,
      { id: "m3", from: "owner", text: "> Source reply for quoting\n\nQuoted question 1", at: iso(NOW) },
      { id: "m4", from: "buddy", text: "Quoted answer 1", at: iso(NOW + 50) },
      { id: "m5", from: "owner", text: "> Source reply for quoting\n\nQuoted drop 2", at: iso(NOW + 100) },
      { id: "m6", from: "buddy", text: "Dropped quoted landed", at: iso(NOW + 150) },
    ];
    await act(async () => {
      resolveDropReconcile?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByText("Dropped quoted landed")).toBeTruthy();
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toBeNull();

    // 3. Quoted retry that is REFUSED AGAIN (definite 429): words AND quote chip are put back into composer & sessionStorage cleanly!
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    fireEvent.change(box, { target: { value: "Quoted refuse twice" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[4]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    await act(async () => {
      streams[5]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("Quoted refuse twice");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Source reply for quoting");
    expect(readCompanionDraft(scope)).toEqual({ text: "Quoted refuse twice", quote: "Source reply for quoting" });

    // 4. Retry that settles offline (unconfirmed 503 with callId): stays cleared in composer AND sessionStorage with no Try again!
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Quoted refuse twice", quote: "Source reply for quoting" },
    });
    await act(async () => {
      streams[6]!.finish({ kind: "json", status: 503, body: { error: "chat_unavailable", callId: "call-retry-off" } });
    });
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Quoted refuse twice", quote: "Source reply for quoting" },
    });
    expect(screen.queryByTestId("companion-again")).toBeNull();
    expect(screen.getByTestId("companion-receipt").textContent).toContain(appEn.companion.notConfirmed);

    // 5. Retry that ends with a committed partial Stop: stays cleared in composer AND sessionStorage while showing Continue/Try again!
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    fireEvent.change(box, { target: { value: "Quoted partial stop" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[7]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("Quoted partial stop");
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Quoted partial stop", quote: "Source reply for quoting" },
    });
    act(() => {
      streams[8]!.emitStart();
      streams[8]!.emitDelta("Halfway retried answer");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("Halfway retried answer"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      streams[8]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "stopped",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m7", from: "owner", text: streams[8]!.text, at: iso(NOW + 200) },
          answer: { id: "m8", from: "buddy", text: "Halfway retried answer", at: iso(NOW + 250), stopReason: "stopped" },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Quoted refuse twice", quote: "Source reply for quoting" },
    });
    expect(screen.getByTestId("companion-stopped-bar")).toBeTruthy();
    expect(screen.getByTestId("companion-continue")).toBeTruthy();
    expect(screen.getByTestId("companion-try-again")).toBeTruthy();
    mv.unmount();

    // 6. Unquoted retry with surviving paused item that had a file (reattachNote): box empties immediately while retry runs,
    // stays clean on commit, AND surviving paused item's reattachNote stays intact (Point 2)!
    sessionStorage.clear();
    writeCompanionDraft(scope, { text: "", paused: [{ text: "Paused with old file", hadFile: true }] });
    const { api: api2, streams: streams2 } = makeStreamingApi();
    const mv2 = render(
      <ManutThread s={appEn} api={api2} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(screen.getByTestId("companion-reattach-note")).toBeTruthy();

    fireEvent.change(box2, { target: { value: "Plain retry msg" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams2[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box2.value).toBe("Plain retry msg");
    fireEvent.click(await screen.findByTestId("companion-again"));
    // Immediately empty while in flight; sessionStorage preserves surviving paused[] + hadFile + unconfirmed WITHOUT putting sent text in unsent draft!
    expect(box2.value).toBe("");
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      hadFile: true,
      paused: [{ text: "Paused with old file" }],
      unconfirmed: { text: "Plain retry msg" },
    });

    await act(async () => {
      streams2[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m10", from: "owner", text: "Plain retry msg", at: iso(NOW) },
          answer: { id: "m11", from: "buddy", text: "Plain retry done", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    expect(box2.value).toBe("");
    expect(screen.getByTestId("companion-reattach-note")).toBeTruthy();
    expect(readCompanionDraft(scope)).toEqual({ text: "", hadFile: true, paused: [{ text: "Paused with old file" }] });
    mv2.unmount();
  });

  it("handles quote-only Try again cleanly and never removes edited text, changed quotes, or attached files when retrying (ManutThread)", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    const { api, streams } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Quote alpha", at: iso(NOW - 60_000) },
        { id: "m3", from: "buddy", text: "Quote beta", at: iso(NOW - 30_000) },
      ],
    });
    const mv = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 4. Quote-only retry (empty typed text + Quote alpha + long paste): empty immediately while running, restored on 2nd refusal, clean on commit!
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    const longPaste = Array.from({ length: 30 }, (_, i) => `Row ${i + 1}: ${"z".repeat(55)}`).join("\n");
    fireEvent.paste(box, { clipboardData: { getData: (t: string) => (t === "text/plain" ? longPaste : "") } });
    await screen.findByTestId("composer-paste-chip");
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quote alpha");

    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(streams[1]!.text).toBe(streams[0]!.text);
    expect(streams[1]!.text).toBe("> Quote alpha\n\npasted text");
    expect(streams[1]!.text).not.toContain("> > ");
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "", quote: "Quote alpha", hadFile: true },
    });

    // Second definite refusal restores Quote alpha chip and sessionStorage cleanly!
    await act(async () => {
      streams[1]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quote alpha");
    expect(readCompanionDraft(scope)).toEqual({ text: "", quote: "Quote alpha", hadFile: true });

    // Third try commits cleanly -> no double `"> "` prefix, quote chip & sessionStorage both clean!
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(streams[2]!.text).toBe(streams[0]!.text);
    expect(streams[2]!.text).toBe("> Quote alpha\n\npasted text");
    expect(streams[2]!.text).not.toContain("> > ");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    await act(async () => {
      streams[2]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m4", from: "owner", text: streams[2]!.text, at: iso(NOW) },
          answer: { id: "m5", from: "buddy", text: "Quote-only done", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(readCompanionDraft(scope)).toBeNull();

    // 5a. Box edited in between refusal and clicking Try again -> edited draft MUST NOT be removed on start OR commit!
    fireEvent.change(box, { target: { value: "Original failed" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[3]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    fireEvent.change(box, { target: { value: "Edited by user" } });
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(box.value).toBe("Edited by user");
    await act(async () => {
      streams[4]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m6", from: "owner", text: "Original failed", at: iso(NOW + 100) },
          answer: { id: "m7", from: "buddy", text: "Original succeeded", at: iso(NOW + 150) },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("Edited by user");
    expect(readCompanionDraft(scope)?.text).toBe("Edited by user");

    // 5b. Quote changed in between refusal and clicking Try again -> changed quote MUST NOT be removed!
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    fireEvent.change(box, { target: { value: "Same text diff quote" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[5]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    fireEvent.click(screen.getAllByTestId("reply-quote")[1]!);
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(box.value).toBe("Same text diff quote");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quote beta");
    await act(async () => {
      streams[6]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m8", from: "owner", text: streams[6]!.text, at: iso(NOW + 200) },
          answer: { id: "m9", from: "buddy", text: "Diff quote succeeded", at: iso(NOW + 250) },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("Same text diff quote");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quote beta");

    // 5c. File attached in between refusal and clicking Try again -> attached file & text MUST NOT be removed!
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box, { target: { value: "Same text with new file" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[7]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    fireEvent.click(screen.getByTestId("chat-attach"));
    const noteFile = new File(["notes content"], "notes.txt", { type: "text/plain" });
    Object.defineProperty(noteFile, "text", { value: async () => "notes content" });
    await act(async () => {
      fireEvent.change(screen.getByTestId("chat-attach-input"), { target: { files: [noteFile] } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByTestId("chat-attached")).toBeTruthy();
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(box.value).toBe("Same text with new file");
    expect(screen.getByTestId("chat-attached")).toBeTruthy();
    await act(async () => {
      streams[8]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m10", from: "owner", text: "Same text with new file", at: iso(NOW + 300) },
          answer: { id: "m11", from: "buddy", text: "Retried without wiping file", at: iso(NOW + 350) },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("Same text with new file");
    expect(screen.getByTestId("chat-attached")).toBeTruthy();
    expect(readCompanionDraft(scope)).toEqual({ text: "Same text with new file", hadFile: true });
    mv.unmount();
  });

  it("gives .pc-queued-text and .pc-quote-text vertical Thai tone-mark breathing room without clipping parents in chat.css", () => {
    const blockOf = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const m = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(chatCss);
      expect(m, selector).not.toBeNull();
      return m![1]!;
    };
    for (const sel of [".pc-queued-text", ".pc-quote-text"]) {
      const body = blockOf(sel);
      expect(body, sel).toContain("padding-block: 0.35em;");
      expect(body, sel).toContain("margin-block: -0.35em;");
    }
    for (const parent of [".pc-queued-card", ".pc-quote-chip"]) {
      expect(blockOf(parent), parent).not.toMatch(/overflow(?:-[a-z]+)?\s*:\s*[^;]*\b(?:hidden|clip|auto|scroll)\b/);
    }
    // Balanced top/bottom spacing on .pc-queued-card while keeping 44px touch targets on .pc-queued-btn
    expect(blockOf(".pc-queued-card")).toContain("padding: 12px 8px 8px 12px;");
    expect(blockOf(".pc-queued-card")).toContain("row-gap: 6px;");
    expect(blockOf(".pc-queued-acts")).toContain("margin-block: -6px;");
    expect(blockOf(".pc-queued-btn")).toContain("min-height: 44px;");
    expect(blockOf(".pc-queued-btn")).toContain("min-width: 44px;");
  });

  it("shows a visible 1-line notice and announces once when Continue finds the stopped answer still saving or offline in ManutThread, and clears it on next action or session end", async () => {
    let companionMode: "ok" | "503" | "offline" | "401" = "ok";
    const onSessionEnded = vi.fn(async () => false);
    const { api, streams } = makeStreamingApi({
      stopResult: { ok: true, delivered: false },
      onCompanionRead: async () => {
        if (companionMode === "offline") throw new Error("network down");
        if (companionMode === "503") return { status: 503, body: { error: "unavailable" } };
        if (companionMode === "401") return { status: 401, body: { error: "session_ended" } };
        return { status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } };
      },
    });
    const mv = render(
      <ManutThread
        s={appEn}
        api={api}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        onSessionEnded={onSessionEnded}
        now={NOW}
      />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    fireEvent.change(box, { target: { value: "Long question" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    act(() => {
      streams[0]!.emitStart();
      streams[0]!.emitDelta("Halfway local");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("Halfway local"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
      await Promise.resolve();
    });

    // 1. Continue while stopped exchange is not saved yet -> shows visible 1-line notice (no role="status") & announces once!
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-continue"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const note = screen.getByTestId("companion-continue-note");
    expect(note.textContent).toBe("Still saving. Try Continue again in a moment.");
    expect(note.getAttribute("role")).toBeNull();
    expect(screen.getByTestId("companion-announce").textContent).toBe("Still saving. Try Continue again in a moment.");

    // 2. Escape clears the notice!
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("companion-continue-note")).toBeNull();

    // 3. Offline network failure on Continue shows honest no-connection wording (NOT "Still saving")!
    companionMode = "offline";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-continue"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("companion-continue-note").textContent).toBe(LIVE_ANSWERS_WORDS.en.continueOffline);
    expect(screen.getByTestId("companion-announce").textContent).toBe(LIVE_ANSWERS_WORDS.en.continueOffline);

    // 4. Non-session-ending 503 failure on Continue shows "Still saving", and clicking Try again clears it!
    companionMode = "503";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-continue"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("companion-continue-note").textContent).toBe("Still saving. Try Continue again in a moment.");
    fireEvent.click(screen.getByTestId("companion-try-again"));
    expect(screen.queryByTestId("companion-continue-note")).toBeNull();
    mv.unmount();

    // 5. 401 session_ended on Continue suppresses companion-continue-note on ManutThread!
    companionMode = "ok";
    const onSessionEnded401 = vi.fn(async () => false);
    const { api: api401, streams: streams401 } = makeStreamingApi({
      stopResult: { ok: true, delivered: false },
      onCompanionRead: async () => {
        if (companionMode === "401") return { status: 401, body: { error: "session_ended" } };
        return { status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } };
      },
    });
    const mv401 = render(
      <ManutThread
        s={appEn}
        api={api401}
        shops={[WS_A]}
        needs={EMPTY_NEEDS}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        onSessionEnded={onSessionEnded401}
        now={NOW}
      />,
    );
    const box401 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box401, { target: { value: "Stop before 401" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    act(() => {
      streams401[0]!.emitStart();
      streams401[0]!.emitDelta("Partial before 401");
    });
    await waitFor(() => expect(screen.getByTestId("companion-streaming").textContent).toContain("Partial before 401"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
      await Promise.resolve();
    });
    companionMode = "401";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-continue"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onSessionEnded401).toHaveBeenCalledWith("session_ended");
    expect(screen.queryByTestId("companion-continue-note")).toBeNull();
    expect(screen.getByTestId<HTMLButtonElement>("companion-continue").disabled).toBe(true);
    mv401.unmount();

    // 6. Background poll triggering endSession clears an ALREADY-VISIBLE companion-continue-note!
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    try {
      let pollMode: "ok" | "503" | "401" = "ok";
      const onPollEnded = vi.fn(async () => false);
      const { api: apiPoll, streams: streamsPoll } = makeStreamingApi({
        stopResult: { ok: true, delivered: false },
        onCompanionRead: async () => {
          if (pollMode === "503") return { status: 503, body: { error: "unavailable" } };
          if (pollMode === "401") return { status: 401, body: { error: "session_ended" } };
          return { status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } };
        },
      });
      const mvPoll = render(
        <ManutThread
          s={appEn}
          api={apiPoll}
          shops={[WS_A]}
          needs={EMPTY_NEEDS}
          answered={new Map()}
          busy={null}
          live
          onAnswer={vi.fn()}
          onPassedOn={vi.fn()}
          onSessionEnded={onPollEnded}
          now={NOW}
        />,
      );
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      const boxPoll = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.change(boxPoll, { target: { value: "Stop before poll end" } });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      act(() => {
        streamsPoll[0]!.emitStart();
        streamsPoll[0]!.emitDelta("Partial before poll");
        vi.advanceTimersByTime(60);
      });
      expect(screen.getByTestId("companion-streaming").textContent).toContain("Partial before poll");
      await act(async () => {
        fireEvent.click(screen.getByTestId("phone-stop"));
        await Promise.resolve();
        await Promise.resolve();
      });
      pollMode = "503";
      await act(async () => {
        fireEvent.click(screen.getByTestId("companion-continue"));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByTestId("companion-continue-note").textContent).toBe("Still saving. Try Continue again in a moment.");

      // Background canSend poll returns 401 session_ended -> endSession MUST clear companion-continue-note!
      pollMode = "401";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onPollEnded).toHaveBeenCalledWith("session_ended");
      expect(screen.queryByTestId("companion-continue-note")).toBeNull();
      expect(screen.getByTestId<HTMLButtonElement>("companion-continue").disabled).toBe(true);
      mvPoll.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a visible 1-line notice and announces once when Continue finds the stopped answer still saving or offline in CloudChatPage, and clears it on next action or session end", async () => {
    let readMode: "stale" | "503" | "offline" | "401" = "stale";
    let readCalls = 0;
    const endedSpy = vi.fn();
    const cloudStreams: Array<{ emitStart: () => void; emitDelta: (t: string) => void }> = [];
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-cnote") {
          readCalls += 1;
          if (readCalls === 1 || readMode === "stale") {
            return { status: 200, body: { thread: { id: "cht-cnote" }, messages: [], next: null } };
          }
          if (readMode === "offline") return { error: "offline" };
          if (readMode === "503") return { status: 503, body: { error: "unavailable" } };
          return { status: 401, body: { error: "session_ended" } };
        }
        if (r.path === "/v1/web/chat/stop") {
          return { status: 200, body: { ok: true, delivered: false } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async (req: CloudStreamRequest): Promise<CloudStreamReply> =>
        new Promise((resolve) => {
          req.signal?.addEventListener("abort", () => resolve({ kind: "stream_aborted" }), { once: true });
          cloudStreams.push({
            emitStart: () => req.onStart?.({ type: "start", requestId: req.requestId, model: "alpha-4", seenAt: iso(NOW) }),
            emitDelta: (t) => req.onDelta?.(t),
          });
        }),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cv = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-cnote" title="CNote" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={endedSpy} />,
    );
    const cBox = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(cBox, { target: { value: "Cloud long question" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    act(() => {
      cloudStreams[0]!.emitStart();
      cloudStreams[0]!.emitDelta("Cloud halfway");
    });
    await waitFor(() => expect(screen.getByTestId("cloud-chat-streaming").textContent).toContain("Cloud halfway"));
    await act(async () => {
      fireEvent.click(screen.getByTestId("phone-stop"));
      await Promise.resolve();
      await Promise.resolve();
    });

    // 1. Stale history -> visible 1-line notice (no role="status") + announced once!
    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const note = screen.getByTestId("cloud-chat-continue-note");
    expect(note.textContent).toBe("Still saving. Try Continue again in a moment.");
    expect(note.getAttribute("role")).toBeNull();
    expect(screen.getByTestId("cloud-chat-announce").textContent).toBe("Still saving. Try Continue again in a moment.");

    // 2. Escape clears it!
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("cloud-chat-continue-note")).toBeNull();

    // 3. Offline failure shows honest no-connection wording (NOT "Still saving")!
    readMode = "offline";
    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("cloud-chat-continue-note").textContent).toBe(LIVE_ANSWERS_WORDS.en.continueOffline);
    expect(screen.getByTestId("cloud-chat-announce").textContent).toBe(LIVE_ANSWERS_WORDS.en.continueOffline);

    // 4. 503 failure shows "Still saving"; 401 session_ended clears & suppresses it; Try again clears it!
    readMode = "503";
    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("cloud-chat-continue-note").textContent).toBe("Still saving. Try Continue again in a moment.");

    readMode = "401";
    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(endedSpy).toHaveBeenCalled();
    expect(screen.queryByTestId("cloud-chat-continue-note")).toBeNull();

    // Re-show 503 notice, then actually click Try again and verify cloud-chat-continue-note clears and retry starts!
    readMode = "503";
    await act(async () => {
      fireEvent.click(screen.getByTestId("cloud-chat-continue"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("cloud-chat-continue-note").textContent).toBe("Still saving. Try Continue again in a moment.");
    fireEvent.click(screen.getByTestId("cloud-chat-try-again"));
    expect(screen.queryByTestId("cloud-chat-continue-note")).toBeNull();
    expect(cloudStreams).toHaveLength(2);
    cv.unmount();
  });

  it("does not restore an already-sent question into the composer after a mid-answer reload in ManutThread or CloudChatPage while preserving paused drafts, mid-turn drafts, queued follow-ups, mid-turn quotes, and definite refusals", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    const { api, streams } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Earlier reply", at: iso(NOW - 60_000) },
      ],
    });

    // 1. ManutThread: submit a message and reload mid-answer -> unsent text stays empty (tracked in unconfirmed), composer opens empty!
    const v1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box1 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box1, { target: { value: "Already sent question" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Already sent question", knownIds: ["cht-1/m1", "cht-1/m2"] },
    });
    v1.unmount();

    const v2 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(box2.value).toBe("");
    v2.unmount();

    // 2. ManutThread: reload mid-answer WITH surviving paused[] + newly typed mid-turn draft + mid-turn quote ->
    //    sent question stays out of composer, while paused[] + mid-turn draft + mid-turn quote DO survive!
    sessionStorage.clear();
    writeCompanionDraft(scope, { text: "", paused: [{ text: "Keep paused card" }] });
    const v3 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box3 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box3, { target: { value: "Sent while paused exists" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      paused: [{ text: "Keep paused card" }],
      unconfirmed: { text: "Sent while paused exists" },
    });
    fireEvent.click(screen.getByTestId("reply-quote"));
    fireEvent.change(box3, { target: { value: "Brand new mid-turn draft" } });
    v3.unmount();

    const v4 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box4 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(box4.value).toBe("Brand new mid-turn draft");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Earlier reply");
    expect(screen.getByTestId("companion-paused").textContent).toContain("Keep paused card");

    // 3. Definite refusal when tab stays open STILL restores to composer + sessionStorage; reload mid-retry keeps box empty initially!
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.click(screen.getByTestId("companion-paused-remove"));
    fireEvent.change(box4, { target: { value: "Definite refusal test" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams.at(-1)!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box4.value).toBe("Definite refusal test");
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "Definite refusal test",
      unconfirmed: { text: "Sent while paused exists" },
    });

    // Click Try again, then reload mid-retry -> stored only in unconfirmed (empty unsent text), composer opens empty!
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "Definite refusal test" },
    });
    v4.unmount();

    const v5 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box5 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(box5.value).toBe("");
    v5.unmount();

    // 4. CloudChatPage (streaming AND buffered): reload mid-answer keeps box empty while preserving paused[] + unconfirmed!
    sessionStorage.clear();
    const cloudStreamScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-reload-s` };
    writeCompanionDraft(cloudStreamScope, { text: "", paused: [{ text: "Cloud stream paused" }] });
    const streamClient = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-reload-s") {
          return { status: 200, body: { thread: { id: "cht-reload-s" }, messages: [{ id: "cs1", from: "buddy", text: "Hi", at: iso(NOW - 60_000) }], next: null } };
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
      sendStream: async () => new Promise<CloudStreamReply>(() => {}),
    });
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const cs1 = render(
      <CloudChatPage client={streamClient} workspace={WS_A} thread="cht-reload-s" title="ReloadS" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const csBox1 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(csBox1, { target: { value: "Cloud sent streaming" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    expect(readCompanionDraft(cloudStreamScope)).toMatchObject({
      text: "",
      paused: [{ text: "Cloud stream paused" }],
      unconfirmed: { text: "Cloud sent streaming", knownIds: ["cs1"] },
    });
    cs1.unmount();

    const cs2 = render(
      <CloudChatPage client={streamClient} workspace={WS_A} thread="cht-reload-s" title="ReloadS" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const csBox2 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    expect(csBox2.value).toBe("");
    expect(screen.getByTestId("cloud-chat-paused").textContent).toContain("Cloud stream paused");
    cs2.unmount();

    // Buffered CloudChatPage reload mid-answer: sent question + sent quote stay out of composer while paused[] + unconfirmed survive!
    sessionStorage.clear();
    const cloudBufScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-reload-b` };
    writeCompanionDraft(cloudBufScope, { text: "", paused: [{ text: "Cloud buffered paused" }] });
    let resolveBufPost: ((r: CloudReply) => void) | null = null;
    const bufClient = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-reload-b") {
          return { status: 200, body: { thread: { id: "cht-reload-b" }, messages: [{ id: "cb1", from: "buddy", text: "Buffered quote source", at: iso(NOW - 60_000) }], next: null } };
        }
        if (r.path === "/v1/web/chat/messages") {
          return new Promise<CloudReply>((resolve) => {
            resolveBufPost = resolve;
          });
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
    });
    const cb1 = render(
      <CloudChatPage client={bufClient} workspace={WS_A} thread="cht-reload-b" title="ReloadB" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const cbBox1 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.click(screen.getByTestId("reply-quote"));
    fireEvent.change(cbBox1, { target: { value: "Cloud sent buffered" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    expect(readCompanionDraft(cloudBufScope)).toMatchObject({
      text: "",
      paused: [{ text: "Cloud buffered paused" }],
      unconfirmed: { text: "Cloud sent buffered", quote: "Buffered quote source", knownIds: ["cb1"] },
    });
    cb1.unmount();
    expect(readCompanionDraft(cloudBufScope)).toMatchObject({
      text: "",
      paused: [{ text: "Cloud buffered paused" }],
      unconfirmed: { text: "Cloud sent buffered", quote: "Buffered quote source", knownIds: ["cb1"] },
    });

    const cb2 = render(
      <CloudChatPage client={bufClient} workspace={WS_A} thread="cht-reload-b" title="ReloadB" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const cbBox2 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    expect(cbBox2.value).toBe("");
    expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
    expect(screen.getByTestId("cloud-chat-paused").textContent).toContain("Cloud buffered paused");

    // Contrast: buffered CloudChatPage definite refusal while tab stays open STILL preserves refused draft in composer & storage!
    fireEvent.change(cbBox2, { target: { value: "Cloud buffered refused" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    expect(readCompanionDraft(cloudBufScope)).toMatchObject({
      text: "",
      paused: [{ text: "Cloud buffered paused" }],
      unconfirmed: { text: "Cloud buffered refused" },
    });
    await act(async () => {
      resolveBufPost?.({ status: 429, body: { error: "rate_limited" } });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cbBox2.value).toBe("Cloud buffered refused");
    expect(readCompanionDraft(cloudBufScope)).toMatchObject({
      text: "Cloud buffered refused",
      paused: [{ text: "Cloud buffered paused" }],
      unconfirmed: { text: "Cloud sent buffered", quote: "Buffered quote source" },
    });
    cb2.unmount();
  });

  it("reconciles unconfirmed reload sends across ManutThread, Try again, CloudChatPage streamed, and CloudChatPage buffered (server holds -> drop; absent after 30s -> restore or pause; sign-out/401 -> wipe; offline -> preserve)", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"],
    });
    const flush = async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    };
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    try {
      // === 1. ManutThread: server holds on 1st read -> dropped; server holds on 2nd read at 30s -> dropped; absent at 30s -> empty box vs non-empty paused card; same-text knownIds guard ===
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      let mServer: TestMessage[] = [
        { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Quoted source", at: iso(NOW - 60_000) },
      ];
      let mReadMode: "ok" | "offline" | "401" = "ok";
      const { api: mApi, streams: mStreams } = makeStreamingApi({
        onCompanionRead: async () => {
          if (mReadMode === "offline") throw new Error("offline");
          if (mReadMode === "401") return { status: 401, body: { error: "signed_out" } };
          return { status: 200, body: { current: { id: "cht-1", segment: 1 }, earlier: [], canSend: true } };
        },
        onThreadRead: async () => {
          if (mReadMode === "offline") throw new Error("offline");
          if (mReadMode === "401") return { status: 401, body: { error: "signed_out" } };
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: mServer, next: null } };
        },
      });

      // 1a. ManutThread: send "Hello" (exact same text as older known m1!) with quote + file -> reload while server does NOT hold new send ->
      //     must NOT falsely match known m1! Wait 30s -> restored into empty composer with quote & reattachNote, ZERO auto-send!
      const mv1 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const mBox1 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.click(screen.getByTestId("reply-quote"));
      fireEvent.change(mBox1, { target: { value: "Hello" } });
      fireEvent.click(screen.getByTestId("chat-attach"));
      fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "secret body" } });
      fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "secret-doc.txt" } });
      fireEvent.click(screen.getByTestId("chat-attach-add"));
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      expect(mStreams).toHaveLength(1);
      // Verify zero filename/bytes in unconfirmed storage
      const rawStored = sessionStorage.getItem(sessionStorage.key(0)!) ?? "";
      expect(rawStored).not.toContain("secret-doc.txt");
      expect(rawStored).not.toContain("secret body");
      mv1.unmount();

      const mv2 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const mBox2 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      // Before 30s: still checking, box stays empty, quote chip absent, reattachNote absent
      expect(mBox2.value).toBe("");
      expect(screen.queryByTestId("composer-quote-chip")).toBeNull();
      expect(screen.queryByTestId("companion-reattach-note")).toBeNull();
      // Transient offline on 30s 2nd read MUST NOT discard `unconfirmed`!
      mReadMode = "offline";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(mBox2.value).toBe("");
      expect(readCompanionDraft(mScope)?.unconfirmed?.text).toBe("Hello");
      // Network returns -> online event runs 2nd read cleanly -> still absent on server -> restores to empty composer with quote & reattachNote, ZERO 2nd POST!
      mReadMode = "ok";
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await flush();
      });
      expect(mBox2.value).toBe("Hello");
      expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quoted source");
      expect(screen.getByTestId("companion-reattach-note")).toBeTruthy();
      expect(readCompanionDraft(mScope)).toEqual({ text: "Hello", quote: "Quoted source", hadFile: true });
      expect(mStreams).toHaveLength(1);
      mv2.unmount();

      // 1b. ManutThread: server DOES hold it on 2nd read (after 30s) -> dropped silently, box stays empty, saved answer appears!
      sessionStorage.clear();
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Arrived at 20s", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      const mv3 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      mServer = [
        ...mServer,
        { id: "m3", from: "owner", text: "Arrived at 20s", at: iso(NOW) },
        { id: "m4", from: "buddy", text: "Server finished saving!", at: iso(NOW + 500) },
      ];
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByText("Server finished saving!")).toBeTruthy();
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      expect(readCompanionDraft(mScope)).toBeNull();
      mv3.unmount();

      // 1c. ManutThread: composer is NON-EMPTY when 30s 2nd read confirms absent -> added as PAUSED CARD (preserving quote & reattachNote), never clobbers new draft!
      sessionStorage.clear();
      writeCompanionDraft(mScope, {
        text: "New draft in box",
        unconfirmed: { text: "Lost while connecting", quote: "Quoted source", hadFile: true, knownIds: ["cht-1/m1", "cht-1/m2", "cht-1/m3", "cht-1/m4"] },
      });
      const mv4 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const mBox4 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      expect(mBox4.value).toBe("New draft in box");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(mBox4.value).toBe("New draft in box");
      expect(screen.getByTestId("companion-paused").textContent).toContain("Lost while connecting");
      expect(screen.getByTestId("companion-reattach-note")).toBeTruthy();
      expect(readCompanionDraft(mScope)).toEqual({
        text: "New draft in box",
        hadFile: true,
        paused: [{ text: "Lost while connecting", quote: "Quoted source" }],
      });
      mv4.unmount();

      // === 2. Try again path: reload mid-retry -> server holds => dropped; absent after 30s => restored ===
      sessionStorage.clear();
      const mvRetry1 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const rBox1 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.change(rBox1, { target: { value: "Retry lost mid-connect" } });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      await act(async () => {
        mStreams.at(-1)!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
      });
      fireEvent.click(screen.getByTestId("companion-again"));
      const postCountBeforeReload = mStreams.length;
      mvRetry1.unmount();

      const mvRetry2 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("Retry lost mid-connect");
      expect(mStreams).toHaveLength(postCountBeforeReload);
      mvRetry2.unmount();

      // Try again where server DOES hold it on 1st read -> dropped immediately!
      sessionStorage.clear();
      mServer = [
        ...mServer,
        { id: "m5", from: "owner", text: "Retry saved on server", at: iso(NOW + 1000) },
        { id: "m6", from: "buddy", text: "Got retry.", at: iso(NOW + 1500) },
      ];
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Retry saved on server", knownIds: ["cht-1/m1", "cht-1/m2", "cht-1/m3", "cht-1/m4"] },
      });
      const mvRetry3 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      expect(readCompanionDraft(mScope)).toBeNull();
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      mvRetry3.unmount();

      // 401 signed_out on 2nd read stops timers and keeps `unconfirmed` scoped for same-person re-sign-in; deliberate sign-out wipes it immediately!
      sessionStorage.clear();
      const on401End = vi.fn(async () => false);
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Keep on 401 until deliberate sign-out", knownIds: ["cht-1/m1", "cht-1/m2", "cht-1/m3", "cht-1/m4", "cht-1/m5", "cht-1/m6"] },
      });
      const mv401 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} onSessionEnded={on401End} now={NOW} />,
      );
      await act(flush);
      mReadMode = "401";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(on401End).toHaveBeenCalledWith("signed_out");
      expect(readCompanionDraft(mScope)?.unconfirmed?.text).toBe("Keep on 401 until deliberate sign-out");
      act(() => {
        window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
      });
      expect(readCompanionDraft(mScope)).toBeNull();
      mv401.unmount();
      mReadMode = "ok";

      // === 3. CloudChatPage STREAMED: server holds -> dropped; absent after 30s -> empty box OR paused card; 401/sign-out -> wiped; chat switch isolates ===
      sessionStorage.clear();
      const cStreamScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-u-stream` };
      let cStreamMsgs: Array<{ id: string; from: "owner" | "buddy"; text: string; at: string }> = [
        { id: "cs1", from: "buddy", text: "Stream intro", at: iso(NOW - 60_000) },
      ];
      let cStreamMode: "ok" | "offline" | "401" = "ok";
      let cStreamPosts = 0;
      const cStreamClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-u-stream") {
            if (cStreamMode === "offline") return { error: "offline" };
            if (cStreamMode === "401") return { status: 401, body: { error: "signed_out" } };
            return { status: 200, body: { thread: { id: "cht-u-stream" }, messages: cStreamMsgs, next: null } };
          }
          if (r.path === "/v1/web/chat/threads/cht-other") {
            return { status: 200, body: { thread: { id: "cht-other" }, messages: [], next: null } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => {
          cStreamPosts += 1;
          return new Promise<CloudStreamReply>(() => {});
        },
      });

      // 3a. Streamed send absent on server -> empty initially, paused card if user typed before 30s!
      const cs1 = render(
        <CloudChatPage client={cStreamClient} workspace={WS_A} thread="cht-u-stream" title="UStream" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const csBox1 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.click(screen.getByTestId("reply-quote"));
      fireEvent.change(csBox1, { target: { value: "Cloud streamed lost" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      expect(cStreamPosts).toBe(1);
      cs1.unmount();

      const cs2 = render(
        <CloudChatPage client={cStreamClient} workspace={WS_A} thread="cht-u-stream" title="UStream" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const csBox2 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      expect(csBox2.value).toBe("");
      // User starts typing a new draft before 30s -> absent unconfirmed must land as a PAUSED CARD!
      fireEvent.change(csBox2, { target: { value: "Fresh cloud draft" } });
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(csBox2.value).toBe("Fresh cloud draft");
      expect(screen.getByTestId("cloud-chat-paused").textContent).toContain("Cloud streamed lost");
      expect(readCompanionDraft(cStreamScope)).toEqual({
        text: "Fresh cloud draft",
        paused: [{ text: "Cloud streamed lost", quote: "Stream intro" }],
      });
      expect(cStreamPosts).toBe(1);
      cs2.unmount();

      // 3b. Streamed send present on server on 1st read -> dropped silently, box stays empty!
      sessionStorage.clear();
      cStreamMsgs = [
        ...cStreamMsgs,
        { id: "cs2", from: "owner", text: "Cloud streamed saved", at: iso(NOW) },
        { id: "cs3", from: "buddy", text: "Saved reply", at: iso(NOW + 50) },
      ];
      writeCompanionDraft(cStreamScope, {
        text: "",
        unconfirmed: { text: "Cloud streamed saved", knownIds: ["cs1"] },
      });
      const cs3 = render(
        <CloudChatPage client={cStreamClient} workspace={WS_A} thread="cht-u-stream" title="UStream" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      expect(readCompanionDraft(cStreamScope)).toBeNull();
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("");
      cs3.unmount();

      // 3c. Switching thread cancels 30s timer so old chat's unconfirmed never leaks into new chat; 401 wipes it!
      sessionStorage.clear();
      writeCompanionDraft(cStreamScope, {
        text: "",
        unconfirmed: { text: "Stay in thread A", knownIds: ["cs1", "cs2", "cs3"] },
      });
      const cEndedSpy = vi.fn();
      const cs4 = render(
        <CloudChatPage client={cStreamClient} workspace={WS_A} thread="cht-u-stream" title="UStream" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEndedSpy} />,
      );
      await act(flush);
      // Switch to cht-other before 30s fires -> timer for cht-u-stream cancelled, cht-other stays empty!
      cs4.rerender(
        <CloudChatPage client={cStreamClient} workspace={WS_A} thread="cht-other" title="Other" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEndedSpy} />,
      );
      await act(async () => {
        await flush();
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("");
      expect(readCompanionDraft(cStreamScope)?.unconfirmed?.text).toBe("Stay in thread A");
      // Switch back, then 401 on 2nd read stops timers while preserving scoped `unconfirmed`; deliberate sign-out wipes it immediately!
      cs4.rerender(
        <CloudChatPage client={cStreamClient} workspace={WS_A} thread="cht-u-stream" title="UStream" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEndedSpy} />,
      );
      await act(flush);
      cStreamMode = "401";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(cEndedSpy).toHaveBeenCalled();
      expect(readCompanionDraft(cStreamScope)?.unconfirmed?.text).toBe("Stay in thread A");
      act(() => {
        window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
      });
      expect(readCompanionDraft(cStreamScope)).toBeNull();
      cs4.unmount();

      // === 4. CloudChatPage BUFFERED: server holds -> dropped; absent after 30s -> restored into empty box (ZERO auto-send); offline preserves until online ===
      sessionStorage.clear();
      const cBufScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-u-buf` };
      let cBufMsgs: Array<{ id: string; from: "owner" | "buddy"; text: string; at: string }> = [
        { id: "cb1", from: "buddy", text: "Buffered intro", at: iso(NOW - 60_000) },
      ];
      let cBufMode: "ok" | "offline" = "ok";
      let cBufPosts = 0;
      const cBufClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-u-buf") {
            if (cBufMode === "offline") return { error: "offline" };
            return { status: 200, body: { thread: { id: "cht-u-buf" }, messages: cBufMsgs, next: null } };
          }
          if (r.path === "/v1/web/chat/messages") {
            cBufPosts += 1;
            return new Promise<CloudReply>(() => {});
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
      });

      // 4a. Buffered send absent -> reload -> offline at 30s keeps it -> online restores into empty box with quote, ZERO 2nd POST!
      const cb1 = render(
        <CloudChatPage client={cBufClient} workspace={WS_A} thread="cht-u-buf" title="UBuf" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const cbBox1 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.click(screen.getByTestId("reply-quote"));
      fireEvent.change(cbBox1, { target: { value: "Buffered never arrived" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      expect(cBufPosts).toBe(1);
      cb1.unmount();

      const cb2 = render(
        <CloudChatPage client={cBufClient} workspace={WS_A} thread="cht-u-buf" title="UBuf" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const cbBox2 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      expect(cbBox2.value).toBe("");
      cBufMode = "offline";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(readCompanionDraft(cBufScope)?.unconfirmed?.text).toBe("Buffered never arrived");
      cBufMode = "ok";
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await flush();
      });
      expect(cbBox2.value).toBe("Buffered never arrived");
      expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Buffered intro");
      expect(readCompanionDraft(cBufScope)).toEqual({ text: "Buffered never arrived", quote: "Buffered intro" });
      expect(cBufPosts).toBe(1);
      cb2.unmount();

      // 4b. Buffered send present on server -> dropped silently, box stays empty!
      sessionStorage.clear();
      cBufMsgs = [
        ...cBufMsgs,
        { id: "cb2", from: "owner", text: "Buffered arrived", at: iso(NOW) },
        { id: "cb3", from: "buddy", text: "Buffered answer", at: iso(NOW + 50) },
      ];
      writeCompanionDraft(cBufScope, {
        text: "",
        unconfirmed: { text: "Buffered arrived", knownIds: ["cb1"] },
      });
      const cb3 = render(
        <CloudChatPage client={cBufClient} workspace={WS_A} thread="cht-u-buf" title="UBuf" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      expect(readCompanionDraft(cBufScope)).toBeNull();
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("");
      cb3.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears restoredFromRef on a new composer send so retrying an older failed row cannot clear a matching new composer draft or quote", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    const { api, streams } = makeStreamingApi({
      initialMessages: [
        { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Quote target", at: iso(NOW - 60_000) },
      ],
    });
    const mv = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 1. Send "Repeat phrase" with quote -> 429 refusal restores both and sets restoredFromRef to key 0.
    fireEvent.click(screen.getByTestId("reply-quote"));
    fireEvent.change(box, { target: { value: "Repeat phrase" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box.value).toBe("Repeat phrase");
    expect(screen.getByTestId("composer-quote-chip")).toBeTruthy();

    // 2. Intervening new composer send MUST clear restoredFromRef!
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    fireEvent.change(box, { target: { value: "Intervening send" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[1]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m3", from: "owner", text: "Intervening send", at: iso(NOW) },
          answer: { id: "m4", from: "buddy", text: "Intervening done", at: iso(NOW + 50) },
          costSatang: 1,
        },
      });
    });

    // 3. User writes a brand-new draft that happens to match the old failed row's text & quote, then retries the older failed row:
    //    their newly typed draft & quote MUST stay untouched!
    fireEvent.click(screen.getAllByTestId("reply-quote")[0]!);
    fireEvent.change(box, { target: { value: "Repeat phrase" } });
    fireEvent.click(await screen.findByTestId("companion-again"));
    expect(box.value).toBe("Repeat phrase");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quote target");
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "Repeat phrase",
      quote: "Quote target",
      unconfirmed: { text: "Repeat phrase", quote: "Quote target" },
    });

    await act(async () => {
      streams[2]!.finish({
        kind: "stream_done",
        frame: {
          type: "done",
          outcome: "done",
          committed: true,
          model: "alpha-4",
          thread: { id: "cht-1", segment: 1 },
          message: { id: "m5", from: "owner", text: streams[2]!.text, at: iso(NOW + 100) },
          answer: { id: "m6", from: "buddy", text: "Older row retried", at: iso(NOW + 150) },
          costSatang: 1,
        },
      });
    });
    expect(box.value).toBe("Repeat phrase");
    expect(screen.getByTestId("composer-quote-chip").textContent).toContain("Quote target");
    expect(readCompanionDraft(scope)).toEqual({ text: "Repeat phrase", quote: "Quote target" });
    mv.unmount();
  });

  it("blocks sub-frame post-sign-out writeCompanionDraft on send, retry, and refusal in ManutThread", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    writeCompanionDraft(scope, { text: "", paused: [{ text: "Private paused draft" }] });
    const { api, streams } = makeStreamingApi();
    const mv = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });

    // 1. Sub-frame sign-out BEFORE clicking Send: blocks writeCompanionDraft and never dispatches a send.
    fireEvent.change(box, { target: { value: "Before sign-out" } });
    const sendBtn = screen.getByRole("button", { name: appEn.companion.send });

    window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
    expect(sessionStorage.length).toBe(0);
    sendBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(sessionStorage.length).toBe(0);
    expect(readCompanionDraft(scope)).toBeNull();
    expect(streams).toHaveLength(0);
    mv.unmount();

    // 2. Sub-frame sign-out BEFORE clicking Try again on a refused row AND before an in-flight refusal settles:
    //    neither Try again nor a late 429 refusal may write back to sessionStorage!
    sessionStorage.clear();
    const { api: api2, streams: streams2 } = makeStreamingApi();
    const mv2 = render(
      <ManutThread s={appEn} api={api2} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box2, { target: { value: "Refused then sign-out" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams2[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    const retryBtn = await screen.findByTestId("companion-again");
    expect(readCompanionDraft(scope)).toEqual({ text: "Refused then sign-out" });

    // Sub-frame sign-out immediately followed by native click on Try again before React flushes clearEpoch:
    window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
    expect(sessionStorage.length).toBe(0);
    retryBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(sessionStorage.length).toBe(0);
    expect(readCompanionDraft(scope)).toBeNull();
    expect(streams2).toHaveLength(1);
    mv2.unmount();

    // 3. In-flight send whose 429 refusal settles immediately after sub-frame sign-out MUST NOT write back to sessionStorage!
    sessionStorage.clear();
    const { api: api3, streams: streams3 } = makeStreamingApi();
    const mv3 = render(
      <ManutThread s={appEn} api={api3} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box3 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box3, { target: { value: "In-flight refusal after sign-out" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
    await act(async () => {
      streams3[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(sessionStorage.length).toBe(0);
    expect(readCompanionDraft(scope)).toBeNull();
    mv3.unmount();
  });

  it("compares buffered sends against raw composer text on unmount and post-commit when typed text is combined with pasted chips (CloudChatPage)", async () => {
    const scope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-buf-paste` };
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    const pastedBody = "P".repeat(1600);
    const expectedCombined = `Question\n\n${pastedBody}`;
    let resolvePost: ((reply: CloudReply) => void) | null = null;
    const postedBodies: string[] = [];

    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-buf-paste") {
          return {
            status: 200,
            body: {
              thread: { id: "cht-buf-paste" },
              messages: [{ id: "bp1", from: "buddy", text: "Hello", at: iso(NOW - 60_000) }],
              next: null,
            },
          };
        }
        if (r.path === "/v1/web/chat/messages") {
          const text = typeof (r.body as { text?: unknown } | undefined)?.text === "string"
            ? (r.body as { text: string }).text
            : "";
          postedBodies.push(text);
          return new Promise<CloudReply>((resolve) => {
            resolvePost = resolve;
          });
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
    });

    // 1. Unmount while buffered send with typed text + 1,600-char collapsed paste is in flight:
    //    must NOT restore `{ text: "Question" }` as unsent text, while keeping full combined text in `unconfirmed`.
    const v1 = render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-buf-paste"
        title="BufPaste"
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
    const box1 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(box1, { target: { value: "Question" } });
    fireEvent.paste(box1, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? pastedBody : ""),
        items: [],
      },
    });
    expect(screen.getByTestId("composer-paste-chip")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    expect(postedBodies).toEqual([expectedCombined]);
    v1.unmount();

    expect(readCompanionDraft(scope)).toEqual({
      text: "",
      unconfirmed: { text: expectedCombined, knownIds: ["bp1"] },
    });

    // 2. Post-commit clear on buffered send with typed text + 1,600-char paste:
    //    replyBuffered must NOT write `{ text: "Question" }` to sessionStorage on commit before Composer clears asynchronously.
    sessionStorage.clear();
    const v2 = render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-buf-paste"
        title="BufPaste"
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
    const box2 = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(box2, { target: { value: "Question" } });
    fireEvent.paste(box2, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? pastedBody : ""),
        items: [],
      },
    });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    const writtenPayloads: string[] = [];
    const origSetItem = Storage.prototype.setItem;
    const setItemTrack = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      writtenPayloads.push(v);
      return origSetItem.call(this, k, v);
    });
    try {
      await act(async () => {
        resolvePost!({
          status: 200,
          body: {
            thread: { id: "cht-buf-paste" },
            message: { id: "bp2", from: "owner", text: expectedCombined, at: iso(NOW) },
            answer: { id: "bp3", from: "buddy", text: "Answered", at: iso(NOW + 50) },
          },
        });
      });
    } finally {
      setItemTrack.mockRestore();
    }

    expect(writtenPayloads.some((raw) => raw.includes('"text":"Question"'))).toBe(false);
    expect(readCompanionDraft(scope)).toBeNull();
    v2.unmount();
  });

  it("keeps syncThreadDraft from writing dispatched buffered text or quote when removing a paused draft or quote chip while pending, while preserving refusal recovery (CloudChatPage)", async () => {
    const scope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-buf-sync` };
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    writeCompanionDraft(scope, { text: "", paused: [{ text: "Saved paused" }] });
    let resolvePost: ((reply: CloudReply) => void) | null = null;

    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-buf-sync") {
          return {
            status: 200,
            body: {
              thread: { id: "cht-buf-sync" },
              messages: [{ id: "bs1", from: "buddy", text: "Intro reply", at: iso(NOW - 60_000) }],
              next: null,
            },
          };
        }
        if (r.path === "/v1/web/chat/messages") {
          return new Promise<CloudReply>((resolve) => {
            resolvePost = resolve;
          });
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
    });

    const v1 = render(
      <CloudChatPage
        client={client}
        workspace={WS_A}
        thread="cht-buf-sync"
        title="BufSync"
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
    const box = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    expect(screen.getByTestId("cloud-chat-paused").textContent).toContain("Saved paused");

    // 1. Attach quote + type "Question" + send buffered (stays pending).
    fireEvent.click(screen.getByTestId("reply-quote"));
    fireEvent.change(box, { target: { value: "Question" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    expect(readCompanionDraft(scope)).toEqual({
      text: "",
      paused: [{ text: "Saved paused" }],
      unconfirmed: { text: "Question", quote: "Intro reply", knownIds: ["bs1"] },
    });

    // 2. Removing the paused draft while buffered send is pending MUST NOT write "Question" or the dispatched quote back!
    fireEvent.click(screen.getByTestId("cloud-chat-paused-remove"));
    expect(readCompanionDraft(scope)).toEqual({
      text: "",
      unconfirmed: { text: "Question", quote: "Intro reply", knownIds: ["bs1"] },
    });

    // 3. Removing the quote chip while buffered send is pending MUST NOT write "Question" back either!
    fireEvent.click(screen.getByTestId("composer-quote-remove"));
    expect(readCompanionDraft(scope)).toEqual({
      text: "",
      unconfirmed: { text: "Question", quote: "Intro reply", knownIds: ["bs1"] },
    });

    // 4. Definite refusal clears bufferedSentRef in finally and restores the box text cleanly!
    await act(async () => {
      resolvePost!({ status: 429, body: { error: "rate_limited" } });
    });
    expect(readCompanionDraft(scope)).toEqual({ text: "Question" });

    // 5. Fresh buffered send with quote that hits definite refusal restores BOTH text and quote cleanly!
    fireEvent.click(screen.getByTestId("reply-quote"));
    fireEvent.change(box, { target: { value: "Refused buffered" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
    await act(async () => {
      resolvePost!({ status: 429, body: { error: "rate_limited" } });
    });
    expect(readCompanionDraft(scope)).toEqual({ text: "Refused buffered", quote: "Intro reply" });
    v1.unmount();
  });

  it("clears cached restored hadFile when dismissing the reattach reminder or removing an attached file after a definite refusal (ManutThread)", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    writeCompanionDraft(scope, { text: "Question", hadFile: true });
    const { api, streams } = makeStreamingApi();

    // 1. Restore { text: "Question", hadFile: true } -> send -> definite 429 refusal -> dismiss reattach reminder:
    //    must persist { text: "Question" } WITHOUT hadFile: true so reload never resurrects the dismissed reminder!
    const v1 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box1 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(box1.value).toBe("Question");
    expect(screen.getByTestId("companion-reattach-note")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(box1.value).toBe("Question");
    expect(screen.getByTestId("companion-reattach-note")).toBeTruthy();
    expect(readCompanionDraft(scope)).toEqual({ text: "Question", hadFile: true });

    fireEvent.click(screen.getByTestId("companion-reattach-dismiss"));
    expect(screen.queryByTestId("companion-reattach-note")).toBeNull();
    expect(readCompanionDraft(scope)).toEqual({ text: "Question" });
    v1.unmount();

    // Reload: dismissed reattach reminder stays gone!
    const v2 = render(
      <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box2 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    expect(box2.value).toBe("Question");
    expect(screen.queryByTestId("companion-reattach-note")).toBeNull();
    v2.unmount();

    // 2. Definite 429 refusal with attached file -> user attaches replacement file then explicitly removes it:
    //    must also clear cached restored hadFile so reload does NOT resurrect reattachNote!
    sessionStorage.clear();
    const { api: api2, streams: streams2 } = makeStreamingApi();
    const v3 = render(
      <ManutThread s={appEn} api={api2} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const box3 = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(box3, { target: { value: "With file" } });
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "body" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "a.txt" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await act(async () => {
      streams2[0]!.finish({ kind: "json", status: 429, body: { error: "rate_limited", retryAfter: 10 } });
    });
    expect(readCompanionDraft(scope)).toEqual({ text: "With file", hadFile: true });

    // Attach replacement file and explicitly remove it -> hadFile MUST be cleared!
    fireEvent.click(screen.getByTestId("chat-attach"));
    fireEvent.change(screen.getByTestId("chat-attach-text"), { target: { value: "body 2" } });
    fireEvent.change(screen.getByTestId("chat-attach-name"), { target: { value: "b.txt" } });
    fireEvent.click(screen.getByTestId("chat-attach-add"));
    fireEvent.click(screen.getByTestId("chat-attached-remove"));
    expect(readCompanionDraft(scope)).toEqual({ text: "With file" });
    v3.unmount();
  });

  it("preserves unconfirmed in sessionStorage across ManutThread stream drop, offline 503, and aborted 0-delta Stop until reconciled (drops on server match, restores after 30s on miss)", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };
    try {
      let serverMessages: TestMessage[] = [
        { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Hi there", at: iso(NOW - 60_000) },
      ];
      let threadReads = 0;
      const { api, streams } = makeStreamingApi({
        initialMessages: serverMessages,
        onThreadRead: async () => {
          threadReads += 1;
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: serverMessages, next: null } };
        },
        stopResult: { ok: true, delivered: false },
      });

      // (a) Stream drop: unconfirmed stays in sessionStorage during the 30s droppedWatch window -> reload -> absent at 30s restores cleanly!
      const v1 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const box1 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.change(box1, { target: { value: "Drop reload me" } });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      await act(async () => {
        streams[0]!.finish({ kind: "stream_dropped" });
        await flush();
      });
      expect(readCompanionDraft(scope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Drop reload me", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      v1.unmount();

      // Reload while server still does not hold it -> empty before 30s, restored after 30s with ZERO auto-send!
      const v1b = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const box1b = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      expect(box1b.value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(box1b.value).toBe("Drop reload me");
      expect(streams).toHaveLength(1);
      v1b.unmount();

      // (b) Non-dropped offline (503 chat_unavailable with callId): unconfirmed stays in sessionStorage -> reload drops if server holds it, restores at 30s if absent!
      sessionStorage.clear();
      const v2 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const box2 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.change(box2, { target: { value: "Offline reload me" } });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      await act(async () => {
        streams[1]!.finish({ kind: "json", status: 503, body: { error: "chat_unavailable", callId: "call-off-keep" } });
        await flush();
      });
      expect(box2.value).toBe("");
      expect(readCompanionDraft(scope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Offline reload me", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      v2.unmount();

      // Server DOES hold "Offline reload me" on reload -> silently dropped, box stays empty!
      serverMessages = [
        ...serverMessages,
        { id: "m3", from: "owner", text: "Offline reload me", at: iso(NOW) },
        { id: "m4", from: "buddy", text: "Saved offline", at: iso(NOW + 50) },
      ];
      const v2b = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      expect(readCompanionDraft(scope)).toBeNull();
      v2b.unmount();

      // (c) Aborted 0-delta Stop: unconfirmed stays in sessionStorage during droppedWatch -> reload recovers after 30s if server never saved it!
      sessionStorage.clear();
      const v3 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const box3 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.change(box3, { target: { value: "Zero delta stop" } });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      fireEvent.click(screen.getByTestId("phone-stop"));
      await act(async () => {
        streams[2]!.finish({ kind: "stream_aborted" });
        await flush();
      });
      expect(box3.value).toBe("");
      expect(readCompanionDraft(scope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Zero delta stop", knownIds: ["cht-1/m1", "cht-1/m2", "cht-1/m3", "cht-1/m4"] },
      });
      v3.unmount();

      const v3b = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const box3b = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      expect(box3b.value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(box3b.value).toBe("Zero delta stop");
      expect(threadReads).toBeGreaterThan(0);
      v3b.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves unconfirmed in sessionStorage across CloudChatPage streamed drop until reconciled (drops on server match, restores after 30s on miss)", async () => {
    const scope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-drop-keep` };
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };
    try {
      const serverMessages: Array<{ id: string; from: "owner" | "buddy"; text: string; at: string }> = [
        { id: "cd1", from: "buddy", text: "Hello cloud", at: iso(NOW - 60_000) },
      ];
      let resolveStream!: (reply: CloudStreamReply) => void;
      const client = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-drop-keep") {
            return { status: 200, body: { thread: { id: "cht-drop-keep" }, messages: serverMessages, next: null } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () =>
          new Promise<CloudStreamReply>((resolve) => {
            resolveStream = resolve;
          }),
      });

      const v1 = render(
        <CloudChatPage client={client} workspace={WS_A} thread="cht-drop-keep" title="DropKeep" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const box1 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.change(box1, { target: { value: "Cloud drop reload" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      await act(async () => {
        resolveStream({ kind: "stream_dropped" });
        await flush();
      });
      expect(readCompanionDraft(scope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Cloud drop reload", knownIds: ["cd1"] },
      });
      v1.unmount();

      // Reload while absent -> restored after 30s!
      const v2 = render(
        <CloudChatPage client={client} workspace={WS_A} thread="cht-drop-keep" title="DropKeep" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const box2 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      expect(box2.value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(box2.value).toBe("Cloud drop reload");
      v2.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps unsent text empty and preserves unconfirmed on CloudChatPage replyBuffered unknown (bare and with paused/quote) and untrusted 200 until reconciled", async () => {
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };
    try {
      // (a) Buffered `unknown` (503 chat_unavailable) WITHOUT paused/quote: preserves `unconfirmed` with empty unsent text!
      const scopeA = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-buf-u1` };
      const msgsA: Array<{ id: string; from: "owner" | "buddy"; text: string; at: string }> = [
        { id: "bu1", from: "buddy", text: "Intro A", at: iso(NOW - 60_000) },
      ];
      let resolvePostA!: (reply: CloudReply) => void;
      const clientA = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-buf-u1") {
            return { status: 200, body: { thread: { id: "cht-buf-u1" }, messages: msgsA, next: null } };
          }
          if (r.path === "/v1/web/chat/messages") {
            return new Promise<CloudReply>((resolve) => {
              resolvePostA = resolve;
            });
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
      });
      const vA1 = render(
        <CloudChatPage client={clientA} workspace={WS_A} thread="cht-buf-u1" title="BufU1" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      fireEvent.change(screen.getByLabelText(cloudReadsEn.replyLabel), { target: { value: "Buffered unknown bare" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      await act(async () => {
        resolvePostA({ status: 503, body: { error: "chat_unavailable" } });
        await flush();
      });
      expect(readCompanionDraft(scopeA)).toEqual({
        text: "",
        unconfirmed: { text: "Buffered unknown bare", knownIds: ["bu1"] },
      });
      vA1.unmount();

      // Reload when absent -> restored after 30s!
      const vA2 = render(
        <CloudChatPage client={clientA} workspace={WS_A} thread="cht-buf-u1" title="BufU1" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const boxA2 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      expect(boxA2.value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(boxA2.value).toBe("Buffered unknown bare");
      vA2.unmount();

      // (b) Buffered `unknown` AND `result.ok && !trusted` (200 with empty written) WITH paused draft + quote:
      //     unsent `sessionStorage.text` MUST stay `""` (never writes dispatched text back!), paused[] stays intact,
      //     and `unconfirmed` stays persisted while reconcile is pending, then drops silently once reconcile confirms server holds it!
      sessionStorage.clear();
      const scopeB = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-buf-u2` };
      writeCompanionDraft(scopeB, { text: "", paused: [{ text: "Keep paused B" }] });
      let threadReadCountB = 0;
      let resolveReconcileB: ((reply: CloudReply) => void) | null = null;
      let resolvePostB!: (reply: CloudReply) => void;
      const clientB = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-buf-u2") {
            threadReadCountB += 1;
            if (threadReadCountB === 1) {
              return { status: 200, body: { thread: { id: "cht-buf-u2" }, messages: [{ id: "bu2", from: "buddy", text: "Quote B", at: iso(NOW - 60_000) }], next: null } };
            }
            return new Promise<CloudReply>((resolve) => {
              resolveReconcileB = resolve;
            });
          }
          if (r.path === "/v1/web/chat/messages") {
            return new Promise<CloudReply>((resolve) => {
              resolvePostB = resolve;
            });
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
      });

      const vB1 = render(
        <CloudChatPage client={clientB} workspace={WS_A} thread="cht-buf-u2" title="BufU2" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      fireEvent.click(screen.getByTestId("reply-quote"));
      fireEvent.change(screen.getByLabelText(cloudReadsEn.replyLabel), { target: { value: "Buffered untrusted 200" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      // 200 OK with empty written (`!trusted`) -> triggers reconcile; before reconcile resolves, text MUST stay "" and unconfirmed MUST stay persisted!
      await act(async () => {
        resolvePostB({ status: 200, body: { thread: { id: "cht-buf-u2" } } });
        await flush();
      });
      expect(readCompanionDraft(scopeB)).toEqual({
        text: "",
        paused: [{ text: "Keep paused B" }],
        unconfirmed: { text: "Buffered untrusted 200", quote: "Quote B", knownIds: ["bu2"] },
      });

      // Reconcile resolves confirming the server holds it -> `unconfirmed` drops silently, unsent `text` stays `""`, `paused` stays intact!
      await act(async () => {
        resolveReconcileB!({
          status: 200,
          body: {
            thread: { id: "cht-buf-u2" },
            messages: [
              { id: "bu2", from: "buddy", text: "Quote B", at: iso(NOW - 60_000) },
              { id: "bu3", from: "owner", text: "> Quote B\n\nBuffered untrusted 200", at: iso(NOW) },
              { id: "bu4", from: "buddy", text: "Confirmed saved", at: iso(NOW + 50) },
            ],
            next: null,
          },
        });
        await flush();
      });
      expect(readCompanionDraft(scopeB)).toEqual({
        text: "",
        paused: [{ text: "Keep paused B" }],
      });
      vB1.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves in-flight unconfirmed on concurrent HTTP 401 signed_out while wiping immediately on deliberate sign-out or ownerOnly (403) in ManutThread", async () => {
    const scope = { person: WS_A.you!, workspace: WS_A.id };

    // (a) Concurrent HTTP 401 signed_out during an in-flight send -> stops timers and preserves unconfirmed; deliberate sign-out wipes it immediately!
    let readModeA: "ok" | "401" = "ok";
    const { api: apiA, streams: streamsA } = makeStreamingApi({
      onThreadRead: async () => {
        if (readModeA === "401") {
          return { status: 401, body: { error: "signed_out" } };
        }
        return {
          status: 200,
          body: {
            thread: { id: "cht-1", segment: 1 },
            messages: [
              { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hello", at: iso(NOW - 60_000) },
            ],
            next: "m0",
          },
        };
      },
    });
    const vA = render(
      <ManutThread s={appEn} api={apiA} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const boxA = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(boxA, { target: { value: "In-flight before 401" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "In-flight before 401" },
    });

    readModeA = "401";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-earlier"));
    });
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "In-flight before 401" },
    });
    // Late stream drop after 401 preserves unconfirmed safely without restarting timers, then deliberate sign-out wipes it!
    await act(async () => {
      streamsA[0]!.finish({ kind: "stream_dropped" });
    });
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "In-flight before 401" },
    });
    act(() => {
      window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
    });
    expect(readCompanionDraft(scope)).toBeNull();
    vA.unmount();

    // (b) Concurrent 403 owner_only during an in-flight send (clearEpoch does NOT increment) -> wipes inFlightUnconfirmed!
    sessionStorage.clear();
    let readModeB: "ok" | "owner_only" = "ok";
    const { api: apiB, streams: streamsB } = makeStreamingApi({
      onThreadRead: async () => {
        if (readModeB === "owner_only") {
          return { status: 403, body: { error: "owner_only" } };
        }
        return {
          status: 200,
          body: {
            thread: { id: "cht-1", segment: 1 },
            messages: [
              { id: "m1", from: "owner", text: "Hi", at: iso(NOW - 120_000) },
              { id: "m2", from: "buddy", text: "Hello", at: iso(NOW - 60_000) },
            ],
            next: "m0",
          },
        };
      },
    });
    const vB = render(
      <ManutThread s={appEn} api={apiB} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
    );
    const boxB = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
    fireEvent.change(boxB, { target: { value: "In-flight before ownerOnly" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    expect(readCompanionDraft(scope)).toMatchObject({
      text: "",
      unconfirmed: { text: "In-flight before ownerOnly" },
    });

    readModeB = "owner_only";
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-earlier"));
    });
    await waitFor(() => expect(readCompanionDraft(scope)).toBeNull());
    await act(async () => {
      streamsB[0]!.finish({ kind: "json", status: 503, body: { error: "chat_unavailable", callId: "call-late-oo" } });
    });
    expect(readCompanionDraft(scope)).toBeNull();
    vB.unmount();
  });

  it("keeps bufferedUnknownDraftRef active during await reconcile on CloudChatPage replyBuffered untrusted 200 so unmount or paused removal never writes dispatched text back", async () => {
    const scope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-buf-untrusted-u` };
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    writeCompanionDraft(scope, { text: "", paused: [{ text: "Keep paused U" }] });
    let reads = 0;
    let resolvePost!: (reply: CloudReply) => void;
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-buf-untrusted-u") {
          reads += 1;
          if (reads === 1) {
            return {
              status: 200,
              body: {
                thread: { id: "cht-buf-untrusted-u" },
                messages: [{ id: "bu-u1", from: "buddy", text: "Intro U", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          // Keep reconcile GET pending while paused card is removed and component unmounts.
          return new Promise<CloudReply>(() => {});
        }
        if (r.path === "/v1/web/chat/messages") {
          return new Promise<CloudReply>((resolve) => {
            resolvePost = resolve;
          });
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
    });

    const v1 = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-buf-untrusted-u" title="BufUntrustedU" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const box = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(box, { target: { value: "Untrusted unmount test" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    // Resolve POST with 200 OK but empty written (`result.ok && !trusted`) -> reconcile starts and stays pending.
    await act(async () => {
      resolvePost({ status: 200, body: { thread: { id: "cht-buf-untrusted-u" } } });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Removing the paused card during `await reconcile` must NOT leak `"Untrusted unmount test"` into unsent text!
    fireEvent.click(screen.getByTestId("cloud-chat-paused-remove"));
    expect(readCompanionDraft(scope)).toEqual({
      text: "",
      unconfirmed: { text: "Untrusted unmount test", knownIds: ["bu-u1"] },
    });

    // Unmounting/reloading during `await reconcile` must ALSO keep unsent text empty while preserving `unconfirmed`!
    v1.unmount();
    expect(readCompanionDraft(scope)).toEqual({
      text: "",
      unconfirmed: { text: "Untrusted unmount test", knownIds: ["bu-u1"] },
    });
  });

  it("preserves a draft edited during CloudChatPage replyBuffered await reconcile when reconcile confirms the sent message landed", async () => {
    const scope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-buf-mid-edit` };
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    writeCompanionDraft(scope, { text: "", paused: [{ text: "Follow-up B", quote: "Paused quote" }] });
    let reads = 0;
    let resolveReconcile!: (reply: CloudReply) => void;
    let resolvePost!: (reply: CloudReply) => void;
    const client = cloudClient({
      send: async (r: CloudRequest): Promise<CloudReply> => {
        if (r.path === "/v1/web/chat/threads/cht-buf-mid-edit") {
          reads += 1;
          if (reads === 1) {
            return {
              status: 200,
              body: {
                thread: { id: "cht-buf-mid-edit" },
                messages: [{ id: "bm1", from: "buddy", text: "Hello B", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          return new Promise<CloudReply>((resolve) => {
            resolveReconcile = resolve;
          });
        }
        if (r.path === "/v1/web/chat/messages") {
          return new Promise<CloudReply>((resolve) => {
            resolvePost = resolve;
          });
        }
        return { status: 200, body: {} };
      },
      forget: async () => true,
    });

    const v1 = render(
      <CloudChatPage client={client} workspace={WS_A} thread="cht-buf-mid-edit" title="BufMidEdit" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
    );
    const box = await screen.findByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
    fireEvent.change(box, { target: { value: "First buffered" } });
    fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

    // POST returns unknown 503 -> reconcile starts and stays pending.
    await act(async () => {
      resolvePost({ status: 503, body: { error: "chat_unavailable" } });
      await Promise.resolve();
      await Promise.resolve();
    });

    // While reconcile is pending, user attaches a new quote and swaps paused card "Follow-up B" into the composer.
    fireEvent.click(screen.getByTestId("reply-quote"));
    fireEvent.click(screen.getByTestId("cloud-chat-paused-edit"));
    expect(box.value).toBe("Follow-up B");
    expect(readCompanionDraft(scope)?.text).toBe("Follow-up B");

    // Reconcile resolves confirming the server holds "First buffered" -> drops `unconfirmed` WITHOUT wiping "Follow-up B"!
    await act(async () => {
      resolveReconcile({
        status: 200,
        body: {
          thread: { id: "cht-buf-mid-edit" },
          messages: [
            { id: "bm1", from: "buddy", text: "Hello B", at: iso(NOW - 60_000) },
            { id: "bm2", from: "owner", text: "First buffered", at: iso(NOW) },
            { id: "bm3", from: "buddy", text: "Saved B", at: iso(NOW + 50) },
          ],
          next: null,
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(box.value).toBe("Follow-up B");
    expect(readCompanionDraft(scope)?.text).toBe("Follow-up B");
    expect(readCompanionDraft(scope)?.unconfirmed).toBeUndefined();
    v1.unmount();
  });

  it("preserves unconfirmed across CloudChatPage sendStreamReply !trusted reconcile and drops on confirm or restores after 30s on miss", async () => {
    const scope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-stream-untrusted` };
    const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };
    try {
      let reads = 0;
      let serverHasMsg = false;
      let resolveReconcile: ((reply: CloudReply) => void) | null = null;
      let resolveStream!: (reply: CloudStreamReply) => void;
      const client = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-stream-untrusted") {
            reads += 1;
            if (reads === 2) {
              return new Promise<CloudReply>((resolve) => {
                resolveReconcile = resolve;
              });
            }
            return {
              status: 200,
              body: {
                thread: { id: "cht-stream-untrusted" },
                messages: serverHasMsg
                  ? [
                      { id: "su1", from: "buddy", text: "Hello stream", at: iso(NOW - 60_000) },
                      { id: "su2", from: "owner", text: "Stream untrusted msg", at: iso(NOW) },
                      { id: "su3", from: "buddy", text: "Stream saved", at: iso(NOW + 50) },
                    ]
                  : [{ id: "su1", from: "buddy", text: "Hello stream", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () =>
          new Promise<CloudStreamReply>((resolve) => {
            resolveStream = resolve;
          }),
      });

      // 1. `!trusted` (200 JSON with empty written): keeps `unconfirmed` during `await reconcile`, and if offline + reload + absent at 30s -> restores cleanly!
      const v1 = render(
        <CloudChatPage client={client} workspace={WS_A} thread="cht-stream-untrusted" title="StreamUntrusted" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      fireEvent.change(screen.getByLabelText(cloudReadsEn.replyLabel), { target: { value: "Stream untrusted msg" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      await act(async () => {
        resolveStream({ kind: "json", status: 200, body: { thread: { id: "cht-stream-untrusted" } } });
        await flush();
      });
      // While reconcile is still pending: `unconfirmed` MUST still be in sessionStorage!
      expect(readCompanionDraft(scope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Stream untrusted msg", knownIds: ["su1"] },
      });

      // Reconcile fails offline -> `unconfirmed` stays intact across reload -> restored after 30s when still absent!
      await act(async () => {
        resolveReconcile?.({ error: "offline" });
        await flush();
      });
      expect(readCompanionDraft(scope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Stream untrusted msg", knownIds: ["su1"] },
      });
      v1.unmount();

      const v2 = render(
        <CloudChatPage client={client} workspace={WS_A} thread="cht-stream-untrusted" title="StreamUntrusted" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const box2 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      expect(box2.value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(box2.value).toBe("Stream untrusted msg");
      v2.unmount();

      // 2. `!trusted` where reconcile confirms server holds it -> `unconfirmed` drops silently!
      sessionStorage.clear();
      reads = 0;
      serverHasMsg = false;
      resolveReconcile = null;
      const v3 = render(
        <CloudChatPage client={client} workspace={WS_A} thread="cht-stream-untrusted" title="StreamUntrusted" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      fireEvent.change(screen.getByLabelText(cloudReadsEn.replyLabel), { target: { value: "Stream untrusted msg" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      await act(async () => {
        resolveStream({ kind: "json", status: 200, body: { thread: { id: "cht-stream-untrusted" } } });
        await flush();
      });
      expect(readCompanionDraft(scope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Stream untrusted msg", knownIds: ["su1"] },
      });
      serverHasMsg = true;
      await act(async () => {
        resolveReconcile?.({
          status: 200,
          body: {
            thread: { id: "cht-stream-untrusted" },
            messages: [
              { id: "su1", from: "buddy", text: "Hello stream", at: iso(NOW - 60_000) },
              { id: "su2", from: "owner", text: "Stream untrusted msg", at: iso(NOW) },
              { id: "su3", from: "buddy", text: "Stream saved", at: iso(NOW + 50) },
            ],
            next: null,
          },
        });
        await flush();
      });
      expect(readCompanionDraft(scope)).toBeNull();
      v3.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves unconfirmed on HTTP 401 expiry (reconciling on remount or same-mount recovery) while wiping immediately on deliberate sign-out, ownerOnly, or another person signing in (ManutThread & CloudChatPage)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };
    try {
      // === 1. ManutThread: recoverable session_ended stops timers & preserves unconfirmed; same-person remount & same-mount recovery reconcile cleanly ===
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      let mMode: "ok" | "session_ended" | "signed_out" = "ok";
      let mServer: TestMessage[] = [
        { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Hi there", at: iso(NOW - 60_000) },
      ];
      let mReads = 0;
      const { api: mApi } = makeStreamingApi({
        onThreadRead: async () => {
          mReads += 1;
          if (mMode === "session_ended") return { status: 401, body: { error: "session_ended" } };
          if (mMode === "signed_out") return { status: 401, body: { error: "signed_out" } };
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: mServer, next: null } };
        },
      });

      // (a) 2nd read hits recoverable session_ended -> timers stop (no extra polls), unconfirmed STAYS in sessionStorage!
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Keep across expiry", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      const onEndFail = vi.fn(async () => false);
      const mv1 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} onSessionEnded={onEndFail} now={NOW} />,
      );
      await act(flush);
      mMode = "session_ended";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(onEndFail).toHaveBeenCalledWith("session_ended");
      expect(readCompanionDraft(mScope)).toEqual({
        text: "",
        unconfirmed: { text: "Keep across expiry", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      const readsAfterExpiry = mReads;
      await act(async () => {
        vi.advanceTimersByTime(60_000);
        await flush();
      });
      expect(mReads).toBe(readsAfterExpiry);
      mv1.unmount();

      // Same-person remount after re-sign-in reconciles cleanly: absent after 30s -> restored into box!
      mMode = "ok";
      const mv2 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      const mBox2 = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      expect(mBox2.value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(mBox2.value).toBe("Keep across expiry");
      mv2.unmount();

      // (b) Same-mount recovery (`onSessionEnded` resolves true): preserved unconfirmed reconciles instead of stalling!
      sessionStorage.clear();
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Same-mount recovered", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      let resolveSessionCheck!: (signedIn: boolean) => void;
      const onEndRecover = vi.fn(() => new Promise<boolean>((r) => {
        resolveSessionCheck = r;
      }));
      const mv3 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} onSessionEnded={onEndRecover} now={NOW} />,
      );
      await act(flush);
      mMode = "session_ended";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(readCompanionDraft(mScope)?.unconfirmed?.text).toBe("Same-mount recovered");
      // Session recovers on the same mount -> server now holds the message -> dropped silently!
      mMode = "ok";
      mServer = [
        ...mServer,
        { id: "m3", from: "owner", text: "Same-mount recovered", at: iso(NOW) },
        { id: "m4", from: "buddy", text: "Recovered answer", at: iso(NOW + 50) },
      ];
      await act(async () => {
        resolveSessionCheck(true);
        await flush();
      });
      expect(readCompanionDraft(mScope)).toBeNull();
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      mv3.unmount();

      // (c) HTTP 401 `signed_out` preserves unconfirmed under the person's scope; deliberate sign-out & another person wipe it immediately!
      sessionStorage.clear();
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Keep on 401 signed_out", knownIds: ["cht-1/m1", "cht-1/m2", "cht-1/m3", "cht-1/m4"] },
      });
      const mv4 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      mMode = "signed_out";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(readCompanionDraft(mScope)).toEqual({
        text: "",
        unconfirmed: { text: "Keep on 401 signed_out", knownIds: ["cht-1/m1", "cht-1/m2", "cht-1/m3", "cht-1/m4"] },
      });
      act(() => {
        window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
      });
      expect(readCompanionDraft(mScope)).toBeNull();
      mv4.unmount();

      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Wipe for other person", knownIds: ["cht-1/m1"] },
      });
      purgeOtherPersonCompanionDrafts("another-person");
      expect(readCompanionDraft(mScope)).toBeNull();

      // === 2. CloudChatPage: recoverable session_ended preserves unconfirmed (reconciling on remount); signed_out & other person wipe it ===
      sessionStorage.clear();
      const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-expiry` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      let cMode: "ok" | "session_ended" | "signed_out" = "ok";
      const cMsgs: Array<{ id: string; from: "owner" | "buddy"; text: string; at: string }> = [
        { id: "ce1", from: "buddy", text: "Intro", at: iso(NOW - 60_000) },
      ];
      let cReads = 0;
      const cClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-expiry") {
            cReads += 1;
            if (cMode === "session_ended") return { status: 401, body: { error: "session_ended" } };
            if (cMode === "signed_out") return { status: 401, body: { error: "signed_out" } };
            return { status: 200, body: { thread: { id: "cht-expiry" }, messages: cMsgs, next: null } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => new Promise<CloudStreamReply>(() => {}),
      });

      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Cloud keep on expiry", knownIds: ["ce1"] },
      });
      const cEndedSpy = vi.fn();
      const cv1 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-expiry" title="Expiry" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEndedSpy} />,
      );
      await act(flush);
      cMode = "session_ended";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(cEndedSpy).toHaveBeenCalledTimes(1);
      expect(readCompanionDraft(cScope)).toEqual({
        text: "",
        unconfirmed: { text: "Cloud keep on expiry", knownIds: ["ce1"] },
      });
      const cReadsAfterExpiry = cReads;
      await act(async () => {
        vi.advanceTimersByTime(60_000);
        await flush();
      });
      expect(cReads).toBe(cReadsAfterExpiry);
      cv1.unmount();

      // Same-person remount after re-sign-in reconciles cleanly -> restored after 30s if absent!
      cMode = "ok";
      const cv2 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-expiry" title="Expiry" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEndedSpy} />,
      );
      await act(flush);
      const cBox2 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      expect(cBox2.value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(cBox2.value).toBe("Cloud keep on expiry");
      cv2.unmount();

      // HTTP 401 signed_out on CloudChatPage preserves unconfirmed under the person's scope; deliberate sign-out wipes it immediately!
      sessionStorage.clear();
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Cloud keep on 401 signed_out", knownIds: ["ce1"] },
      });
      const cv3 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-expiry" title="Expiry" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEndedSpy} />,
      );
      await act(flush);
      cMode = "signed_out";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(readCompanionDraft(cScope)).toEqual({
        text: "",
        unconfirmed: { text: "Cloud keep on 401 signed_out", knownIds: ["ce1"] },
      });
      act(() => {
        window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
      });
      expect(readCompanionDraft(cScope)).toBeNull();
      cv3.unmount();

      // Another person opening CloudChatPage wipes previous person's preserved unconfirmed immediately!
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Cloud wipe other person", knownIds: ["ce1"] },
      });
      const cvOther = render(
        <CloudChatPage client={cClient} workspace={{ ...WS_A, you: "other-person" }} thread="cht-expiry" title="Expiry" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      expect(readCompanionDraft(cScope)).toBeNull();
      cvOther.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds same-mount unconfirmed recovery to once when chat reads keep returning 401 session_ended while account check returns signedIn true (ManutThread)", async () => {
    const mScope = { person: WS_A.you!, workspace: WS_A.id };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async (ticks = 30) => {
      for (let i = 0; i < ticks; i += 1) await Promise.resolve();
    };
    try {
      let mMode: "ok" | "session_ended" = "ok";
      let mServer: TestMessage[] = [
        { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Hi there", at: iso(NOW - 60_000) },
      ];
      let mReads = 0;
      const { api } = makeStreamingApi({
        onThreadRead: async () => {
          mReads += 1;
          if (mMode === "session_ended") return { status: 401, body: { error: "session_ended" } };
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: mServer, next: null } };
        },
      });

      // 1. Chat read answers 401 session_ended forever while account check answers signedIn: true ->
      //    MUST stop after 1 bounded recovery attempt (no infinite loop!) and preserve unconfirmed in sessionStorage.
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Bounded recovery msg", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      let sessionChecks = 0;
      const onSessionEnded = vi.fn(async () => {
        sessionChecks += 1;
        // Safety cap in test harness so an unbounded loop terminates cleanly instead of hanging Vitest.
        return sessionChecks <= 10;
      });
      const v1 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} onSessionEnded={onSessionEnded} now={NOW} />,
      );
      await act(() => flush());
      expect(mReads).toBe(1);

      mMode = "session_ended";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush(60);
      });
      // 1 opening read + 1 30s read (401) + 1 single bounded resume read (401) = 3 total reads, 2 account checks.
      expect(mReads).toBe(3);
      expect(sessionChecks).toBe(2);
      expect(readCompanionDraft(mScope)).toEqual({
        text: "",
        unconfirmed: { text: "Bounded recovery msg", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      v1.unmount();

      // 2. A successful `ok` chat read resets the recovery allowance so a later expiry can recover once again.
      sessionStorage.clear();
      mReads = 0;
      mMode = "ok";
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Reset after ok read", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      let checks2 = 0;
      const onSessionEnded2 = vi.fn(async () => {
        checks2 += 1;
        if (checks2 === 1) {
          mMode = "ok";
        } else if (checks2 === 2) {
          mMode = "ok";
          mServer = [
            ...mServer,
            { id: "m3", from: "owner", text: "Reset after ok read", at: iso(NOW) },
            { id: "m4", from: "buddy", text: "Saved later", at: iso(NOW + 50) },
          ];
        }
        return checks2 <= 5;
      });
      const v2 = render(
        <ManutThread s={appEn} api={api} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} onSessionEnded={onSessionEnded2} now={NOW} />,
      );
      await act(() => flush());
      // First 30s expiry -> recovers once -> chat read succeeds (still absent) -> resets allowance & arms next 30s timer.
      mMode = "session_ended";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(checks2).toBe(1);
      expect(readCompanionDraft(mScope)?.unconfirmed?.text).toBe("Reset after ok read");
      // Second 30s expiry -> allowance was reset by the earlier ok read -> recovers once more and drops saved unconfirmed!
      mMode = "session_ended";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(checks2).toBe(2);
      expect(readCompanionDraft(mScope)).toBeNull();
      v2.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves unconfirmed across HTTP 401 signed_out in ManutThread and CloudChatPage until same-person remount, while wiping immediately on deliberate sign-out, cross-tab broadcast, ownerOnly, and another person signing in", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    try {
      // 1. ManutThread: HTTP 401 signed_out stops timers and PRESERVES unconfirmed for same-person remount!
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      let mMode: "ok" | "signed_out" = "ok";
      const { api: mApi } = makeStreamingApi({
        onThreadRead: async () => {
          if (mMode === "signed_out") return { status: 401, body: { error: "signed_out" } };
          return {
            status: 200,
            body: {
              thread: { id: "cht-1", segment: 1 },
              messages: [
                { id: "m1", from: "owner", text: "Hello", at: iso(NOW - 120_000) },
                { id: "m2", from: "buddy", text: "Hi there", at: iso(NOW - 60_000) },
              ],
              next: null,
            },
          };
        },
      });
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Keep across 401 signed_out", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      const mv1 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} onSessionEnded={vi.fn(async () => false)} now={NOW} />,
      );
      await act(flush);
      mMode = "signed_out";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(readCompanionDraft(mScope)).toEqual({
        text: "",
        unconfirmed: { text: "Keep across 401 signed_out", knownIds: ["cht-1/m1", "cht-1/m2"] },
      });
      mv1.unmount();

      // Same-person remount reconciles cleanly (absent after 30s -> restored into box).
      mMode = "ok";
      const mv2 = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("Keep across 401 signed_out");
      mv2.unmount();

      // 2. CloudChatPage: HTTP 401 signed_out stops timers and PRESERVES unconfirmed for same-person remount!
      sessionStorage.clear();
      const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-401so` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      let cMode: "ok" | "signed_out" = "ok";
      const cClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-401so") {
            if (cMode === "signed_out") return { status: 401, body: { error: "signed_out" } };
            return {
              status: 200,
              body: {
                thread: { id: "cht-401so" },
                messages: [{ id: "cs401", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => new Promise<CloudStreamReply>(() => {}),
      });
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Cloud keep across 401 signed_out", knownIds: ["cs401"] },
      });
      const cEnded = vi.fn();
      const cv1 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-401so" title="401SO" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEnded} />,
      );
      await act(flush);
      cMode = "signed_out";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(cEnded).toHaveBeenCalledTimes(1);
      expect(readCompanionDraft(cScope)).toEqual({
        text: "",
        unconfirmed: { text: "Cloud keep across 401 signed_out", knownIds: ["cs401"] },
      });
      cv1.unmount();

      // Same-person remount reconciles cleanly -> restored after 30s if absent.
      cMode = "ok";
      const cv2 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-401so" title="401SO" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEnded} />,
      );
      await act(flush);
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("");
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("Cloud keep across 401 signed_out");
      cv2.unmount();

      // 3. Deliberate sign-out in another tab (BroadcastChannel `"signed_out"`) AND deliberate sign-out here (`COMPANION_SIGN_OUT_EVENT`) wipe unconfirmed immediately!
      sessionStorage.clear();
      const listeners: Array<(event: MessageEvent) => void> = [];
      class FakeBroadcastChannel {
        onmessage: ((event: MessageEvent) => void) | null = null;
        constructor(_name: string) {
          listeners.push((event) => this.onmessage?.(event));
        }
        close() {}
      }
      vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Wipe on cross-tab sign-out", knownIds: ["cs401"] },
      });
      const cv3 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-401so" title="401SO" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      act(() => {
        for (const fn of listeners) fn({ data: "signed_out" } as MessageEvent);
      });
      expect(readCompanionDraft(cScope)).toBeNull();
      cv3.unmount();

      // Deliberate sign-out in this tab (`COMPANION_SIGN_OUT_EVENT`) + another person signing in (`purgeOtherPersonCompanionDrafts`):
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Wipe on local sign-out", knownIds: ["cs401"] },
      });
      const cv4 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-401so" title="401SO" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      act(() => {
        window.dispatchEvent(new Event(COMPANION_SIGN_OUT_EVENT));
      });
      expect(readCompanionDraft(cScope)).toBeNull();
      cv4.unmount();

      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Wipe on other person", knownIds: ["cht-1/m1"] },
      });
      purgeOtherPersonCompanionDrafts("different-person");
      expect(readCompanionDraft(mScope)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops active droppedWatch timers and listeners on HTTP 401 from older/earlier in ManutThread and CloudChatPage while preserving unconfirmed and avoiding dual-reconciler races on recovery", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    try {
      // === 1. ManutThread: stream_dropped arms droppedWatch -> older() hits 401 -> stops droppedWatch timers & listeners, keeps unconfirmed, and same-mount recovery runs ONLY resumeReloadUnconfirmed ===
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      let mMode: "ok" | "401" = "ok";
      let mServer: TestMessage[] = Array.from({ length: 30 }, (_, idx) => ({
        id: `m${idx + 1}`,
        from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
        text: idx === 29 ? "Hi there" : `Msg ${idx + 1}`,
        at: iso(NOW - (30 - idx) * 1000),
      }));
      let mReads = 0;
      const { api: mApi, streams: mStreams } = makeStreamingApi({
        onThreadRead: async () => {
          mReads += 1;
          if (mMode === "401") return { status: 401, body: { error: "session_ended" } };
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: mServer, next: "m0" } };
        },
      });
      let resolveSession!: (signedIn: boolean) => void;
      const onSessionEnded = vi.fn(() => new Promise<boolean>((r) => {
        resolveSession = r;
      }));

      const mv = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} onSessionEnded={onSessionEnded} now={NOW} />,
      );
      await act(flush);
      const mBox = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.change(mBox, { target: { value: "Drop before 401" } });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

      // Stream drops -> droppedWatch runs 1st check (not_yet), arms 30s timer + online/focus listeners, shows companion-unconfirmed-drop.
      await act(async () => {
        mStreams[0]!.finish({ kind: "stream_dropped" });
        await flush();
      });
      expect(screen.getByTestId("companion-unconfirmed-drop")).toBeTruthy();
      expect(readCompanionDraft(mScope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Drop before 401" },
      });

      // Concurrent older() hits 401 -> endSession MUST clear droppedWatch & its failed activeTurn while keeping unconfirmed!
      mMode = "401";
      await act(async () => {
        fireEvent.click(screen.getByTestId("companion-earlier"));
        await flush();
      });
      expect(onSessionEnded).toHaveBeenCalledWith("session_ended");
      expect(screen.queryByTestId("companion-unconfirmed-drop")).toBeNull();
      expect(readCompanionDraft(mScope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Drop before 401" },
      });

      // While expired, online/focus events and 60s timer advance MUST fire ZERO reads!
      const readsAfter401 = mReads;
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(60_000);
        await flush();
      });
      expect(mReads).toBe(readsAfter401);

      // Same-mount recovery (`signedIn: true`): ONLY resumeReloadUnconfirmed runs (exactly +1 thread read, no orphaned droppedWatch)!
      mMode = "ok";
      mServer = [
        ...mServer,
        { id: "m31", from: "owner", text: "Drop before 401", at: iso(NOW) },
        { id: "m32", from: "buddy", text: "Recovered after drop", at: iso(NOW + 50) },
      ];
      await act(async () => {
        resolveSession(true);
        await flush();
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("focus"));
        await flush();
      });
      expect(mReads).toBe(readsAfter401 + 1);
      expect(readCompanionDraft(mScope)).toBeNull();
      mv.unmount();

      // === 2. CloudChatPage: stream_dropped arms droppedWatch -> earlier() hits 401 -> stops droppedWatch timers & listeners, keeps unconfirmed ===
      sessionStorage.clear();
      const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-drop-401` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      let cMode: "ok" | "401" = "ok";
      let cReads = 0;
      let resolveCloudStream!: (reply: CloudStreamReply) => void;
      const cClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-drop-401") {
            cReads += 1;
            if (cMode === "401") return { status: 401, body: { error: "session_ended" } };
            return {
              status: 200,
              body: {
                thread: { id: "cht-drop-401" },
                messages: [{ id: "cd401", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: "c0",
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () =>
          new Promise<CloudStreamReply>((resolve) => {
            resolveCloudStream = resolve;
          }),
      });
      const cEnded = vi.fn();
      const cv = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-drop-401" title="Drop401" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={cEnded} />,
      );
      await act(flush);
      fireEvent.change(screen.getByLabelText(cloudReadsEn.replyLabel), { target: { value: "Cloud drop before 401" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));

      await act(async () => {
        resolveCloudStream({ kind: "stream_dropped" });
        await flush();
      });
      expect(screen.getByTestId("cloud-chat-outgoing")).toBeTruthy();
      expect(screen.getByTestId("cloud-chat-receipt").textContent).toBe(cloudReadsEn.replyUnknown);
      expect(readCompanionDraft(cScope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Cloud drop before 401" },
      });

      // Concurrent earlier() hits 401 -> notifyEnded MUST stop droppedWatch & clear failed activeTurn while keeping unconfirmed!
      cMode = "401";
      await act(async () => {
        fireEvent.click(screen.getByTestId("cloud-earlier"));
        await flush();
      });
      expect(cEnded).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("cloud-chat-outgoing")).toBeNull();
      expect(screen.queryByTestId("cloud-chat-receipt")).toBeNull();
      expect(readCompanionDraft(cScope)).toMatchObject({
        text: "",
        unconfirmed: { text: "Cloud drop before 401" },
      });

      const cReadsAfter401 = cReads;
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(60_000);
        await flush();
      });
      expect(cReads).toBe(cReadsAfter401);
      cv.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("wipes unconfirmed and stops retries on 403 owner_only during delayed CloudChatPage recovery", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    try {
      const scope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-oo-delayed` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      let mode: "ok" | "owner_only" = "ok";
      let reads = 0;
      const client = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-oo-delayed") {
            reads += 1;
            if (mode === "owner_only") return { status: 403, body: { error: "owner_only" } };
            return {
              status: 200,
              body: {
                thread: { id: "cht-oo-delayed" },
                messages: [{ id: "co1", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => new Promise<CloudStreamReply>(() => {}),
      });
      writeCompanionDraft(scope, {
        text: "",
        unconfirmed: { text: "Drop on owner_only", knownIds: ["co1"] },
      });
      const endedSpy = vi.fn();
      const cv = render(
        <CloudChatPage client={client} workspace={WS_A} thread="cht-oo-delayed" title="OwnerOnly" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={endedSpy} />,
      );
      await act(flush);

      mode = "owner_only";
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(endedSpy).toHaveBeenCalledTimes(1);
      expect(readCompanionDraft(scope)).toBeNull();

      // Must NOT arm offline retry listeners after terminal owner_only refusal.
      const readsAfterRefusal = reads;
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(60_000);
        await flush();
      });
      expect(reads).toBe(readsAfterRefusal);
      cv.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves newly typed matching text after reload when CloudChatPage delayed recovery confirms an earlier send", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    try {
      const scope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-same-retype` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      let serverHas = false;
      const client = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-same-retype") {
            return {
              status: 200,
              body: {
                thread: { id: "cht-same-retype" },
                messages: serverHas
                  ? [
                      { id: "cs1", from: "buddy", text: "Intro", at: iso(NOW - 60_000) },
                      { id: "cs2", from: "owner", text: "Same wording", at: iso(NOW) },
                      { id: "cs3", from: "buddy", text: "Answered", at: iso(NOW + 50) },
                    ]
                  : [{ id: "cs1", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => new Promise<CloudStreamReply>(() => {}),
      });
      writeCompanionDraft(scope, {
        text: "",
        unconfirmed: { text: "Same wording", knownIds: ["cs1"] },
      });
      const cv = render(
        <CloudChatPage client={client} workspace={WS_A} thread="cht-same-retype" title="SameRetype" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const box = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      expect(box.value).toBe("");

      // After reload, the user newly types text identical to the earlier pending send before 30s confirms it.
      fireEvent.change(box, { target: { value: "Same wording" } });
      expect(box.value).toBe("Same wording");

      serverHas = true;
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      // Confirming the earlier send drops `unconfirmed` WITHOUT erasing the user's newly typed draft!
      expect(box.value).toBe("Same wording");
      expect(readCompanionDraft(scope)).toEqual({ text: "Same wording" });
      cv.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears CloudChatPage buffered unknown replyError when delayed recovery confirms that send, without clearing a newer send's refusal error", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    };
    try {
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      // 1. Delayed confirmation clears the owning attempt's `unknown` banner and empties box/storage.
      const scopeA = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-err-clear` };
      let savedA = false;
      const clientA = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-err-clear") {
            return {
              status: 200,
              body: {
                thread: { id: "cht-err-clear" },
                messages: savedA
                  ? [
                      { id: "ec1", from: "buddy", text: "Intro", at: iso(NOW - 60_000) },
                      { id: "ec2", from: "owner", text: "Confirm buffered error", at: iso(NOW) },
                      { id: "ec3", from: "buddy", text: "Saved", at: iso(NOW + 50) },
                    ]
                  : [{ id: "ec1", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          if (r.path === "/v1/web/chat/messages") {
            return { status: 503, body: { error: "chat_unavailable" } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
      });
      const vA = render(
        <CloudChatPage client={clientA} workspace={WS_A} thread="cht-err-clear" title="ErrClear" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const boxA = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.change(boxA, { target: { value: "Confirm buffered error" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      expect(screen.getByTestId("cloud-reply-error").textContent).toBe(cloudReadsEn.replyUnknown);

      savedA = true;
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.queryByTestId("cloud-reply-error")).toBeNull();
      expect(boxA.value).toBe("");
      expect(readCompanionDraft(scopeA)).toBeNull();
      vA.unmount();

      // 2. A newer send's refusal error (`rate_limited`) MUST NOT be cleared when an older unknown send is confirmed!
      sessionStorage.clear();
      let postCountB = 0;
      let savedB = false;
      const clientB = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-err-newer") {
            return {
              status: 200,
              body: {
                thread: { id: "cht-err-newer" },
                messages: savedB
                  ? [
                      { id: "en1", from: "buddy", text: "Intro", at: iso(NOW - 60_000) },
                      { id: "en2", from: "owner", text: "First unknown", at: iso(NOW) },
                      { id: "en3", from: "buddy", text: "Saved first", at: iso(NOW + 50) },
                    ]
                  : [{ id: "en1", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          if (r.path === "/v1/web/chat/messages") {
            postCountB += 1;
            if (postCountB === 1) return { status: 503, body: { error: "chat_unavailable" } };
            return { status: 429, body: { error: "rate_limited" } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
      });
      const vB = render(
        <CloudChatPage client={clientB} workspace={WS_A} thread="cht-err-newer" title="ErrNewer" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      const boxB = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.change(boxB, { target: { value: "First unknown" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      expect(screen.getByTestId("cloud-reply-error").textContent).toBe(cloudReadsEn.replyUnknown);

      // User writes a different message and hits 429 rate_limited.
      fireEvent.change(boxB, { target: { value: "Second refused" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      expect(screen.getByTestId("cloud-reply-error").textContent).toBe(cloudReadsEn.sendFailed("rate_limited"));

      // Earlier "First unknown" confirms at 30s -> must NOT wipe "Second refused" or its rate_limited banner!
      savedB = true;
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByTestId("cloud-reply-error").textContent).toBe(cloudReadsEn.sendFailed("rate_limited"));
      expect(boxB.value).toBe("Second refused");
      vB.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("scans bounded older pages when newer messages pushed the pre-send boundary off page 1 so accepted sends are never falsely restored (ManutThread & CloudChatPage)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    try {
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      // 1. CloudChatPage: page 1 holds 50 newer messages (none of knownIds); page 2 holds knownId + saved send -> drops silently, box stays empty!
      const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-scroll-past` };
      const page1Cloud = Array.from({ length: 50 }, (_, idx) => ({
        id: `p1-${idx + 1}`,
        from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
        text: `Newer msg ${idx + 1}`,
        at: iso(NOW + idx * 100),
      }));
      let includeSavedOnPage2 = true;
      const cClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-scroll-past") {
            const before = r.query?.before;
            if (!before) {
              return { status: 200, body: { thread: { id: "cht-scroll-past" }, messages: page1Cloud, next: "p1-1" } };
            }
            const page2 = includeSavedOnPage2
              ? [
                  { id: "p0-1", from: "buddy" as const, text: "Pre-send msg", at: iso(NOW - 60_000) },
                  { id: "p0-2", from: "owner" as const, text: "Scrolled off page 1", at: iso(NOW - 10_000) },
                  { id: "p0-3", from: "buddy" as const, text: "Answer on page 2", at: iso(NOW - 9_000) },
                ]
              : [{ id: "p0-1", from: "buddy" as const, text: "Pre-send msg", at: iso(NOW - 60_000) }];
            return { status: 200, body: { thread: { id: "cht-scroll-past" }, messages: page2, next: null } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => new Promise<CloudStreamReply>(() => {}),
      });

      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Scrolled off page 1", knownIds: ["p0-1"] },
      });
      const cv1 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-scroll-past" title="ScrollPast" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      // Found on page 2 -> dropped silently, NEVER falsely restored into composer!
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("");
      expect(readCompanionDraft(cScope)).toBeNull();
      cv1.unmount();

      // 2. CloudChatPage: page 2 reaches knownId `p0-1` and message is genuinely absent -> restored cleanly!
      includeSavedOnPage2 = false;
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Truly absent after scroll", knownIds: ["p0-1"] },
      });
      const cv2 = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-scroll-past" title="ScrollPast" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("Truly absent after scroll");
      cv2.unmount();

      // 3. ManutThread: page 1 holds 30 newer messages (`m31..m60`); page 2 (`before: "m31"`) holds knownId `m1` + saved send -> drops silently, box stays empty!
      sessionStorage.clear();
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      const page1Manut: TestMessage[] = Array.from({ length: 30 }, (_, idx) => ({
        id: `m${31 + idx}`,
        from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
        text: `Newer manut ${31 + idx}`,
        at: iso(NOW + idx * 100),
      }));
      const page2Manut: TestMessage[] = [
        { id: "m1", from: "buddy", text: "Pre-send manut", at: iso(NOW - 60_000) },
        { id: "m2", from: "owner", text: "Manut scrolled off page 1", at: iso(NOW - 10_000) },
        { id: "m3", from: "buddy", text: "Manut answer page 2", at: iso(NOW - 9_000) },
      ];
      const { api: mApi } = makeStreamingApi();
      mApi.thread = vi.fn(async (_shop, _id, page) => {
        if (!page?.before) {
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: page1Manut, next: "m31" } };
        }
        return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: page2Manut, next: null } };
      });
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Manut scrolled off page 1", knownIds: ["cht-1/m1"] },
      });
      const mv = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      expect(readCompanionDraft(mScope)).toBeNull();
      mv.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not overwrite newer completed exchanges with a stale page-1 snapshot when deferred page-2 unconfirmed recovery resolves (ManutThread & CloudChatPage)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    try {
      // 1. ManutThread: page 2 is deferred while a newer send completes; resolving page 2 clears unconfirmed without erasing the newer exchange.
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      const page1Manut: TestMessage[] = Array.from({ length: 30 }, (_, idx) => ({
        id: `m${31 + idx}`,
        from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
        text: `History manut ${31 + idx}`,
        at: iso(NOW + idx * 100),
      }));
      let resolveManutPage2!: (ans: WebAnswer) => void;
      const { api: mApi, streams: mStreams } = makeStreamingApi();
      mApi.thread = vi.fn(async (_shop, _id, page) => {
        if (!page?.before) {
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: page1Manut, next: "m31" } };
        }
        return new Promise<WebAnswer>((resolve) => {
          resolveManutPage2 = resolve;
        });
      });
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Original manut on page 2", knownIds: ["cht-1/m1"] },
      });
      const mv = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);

      // Trigger 30s second read -> reads page 1 (no match), then pauses awaiting deferred page 2.
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(typeof resolveManutPage2).toBe("function");

      // While page 2 is still in flight, complete a different send cleanly (`m61` continues `m60`).
      const mBox = screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel });
      fireEvent.change(mBox, { target: { value: "Newer send B" } });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      await act(async () => {
        mStreams[0]!.finish({
          kind: "stream_done",
          frame: {
            type: "done",
            outcome: "done",
            committed: true,
            model: "alpha-4",
            thread: { id: "cht-1", segment: 1 },
            message: { id: "m61", from: "owner", text: "Newer send B", at: iso(NOW + 40_000) },
            answer: { id: "m62", from: "buddy", text: "Newer answer B", at: iso(NOW + 40_100), model: "alpha-4" },
            costSatang: 0,
          },
        });
        await flush();
      });
      expect(screen.getByText("Newer send B")).toBeTruthy();
      expect(screen.getByText("Newer answer B")).toBeTruthy();

      // Now deferred page 2 resolves confirming the original send -> clears unconfirmed, MUST NOT wipe Newer send B / Newer answer B!
      await act(async () => {
        resolveManutPage2({
          status: 200,
          body: {
            thread: { id: "cht-1", segment: 1 },
            messages: [
              { id: "m1", from: "buddy", text: "Pre-send manut", at: iso(NOW - 60_000) },
              { id: "m2", from: "owner", text: "Original manut on page 2", at: iso(NOW - 10_000) },
              { id: "m3", from: "buddy", text: "Original answer", at: iso(NOW - 9_000) },
            ],
            next: null,
          },
        });
        await flush();
      });
      expect(readCompanionDraft(mScope)).toBeNull();
      expect(screen.getByText("Newer send B")).toBeTruthy();
      expect(screen.getByText("Newer answer B")).toBeTruthy();
      mv.unmount();

      // 2. CloudChatPage: page 2 is deferred while a newer send completes; resolving page 2 clears unconfirmed without erasing the newer exchange.
      sessionStorage.clear();
      const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-stale-p1` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      const page1Cloud = Array.from({ length: 50 }, (_, idx) => ({
        id: `p1-${idx + 1}`,
        from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
        text: `History cloud ${idx + 1}`,
        at: iso(NOW + idx * 100),
      }));
      let resolveCloudPage2!: (reply: CloudReply) => void;
      let resolveCloudSend!: (reply: CloudStreamReply) => void;
      const cClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-stale-p1") {
            if (!r.query?.before) {
              return { status: 200, body: { thread: { id: "cht-stale-p1" }, messages: page1Cloud, next: "p1-1" } };
            }
            return new Promise<CloudReply>((resolve) => {
              resolveCloudPage2 = resolve;
            });
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () =>
          new Promise<CloudStreamReply>((resolve) => {
            resolveCloudSend = resolve;
          }),
      });
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Cloud original on page 2", knownIds: ["p0-1"] },
      });
      const cv = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-stale-p1" title="StaleP1" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);

      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(typeof resolveCloudPage2).toBe("function");

      // While page 2 is still pending, complete a newer send cleanly.
      const cBox = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.change(cBox, { target: { value: "Cloud newer send B" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      await act(async () => {
        resolveCloudSend({
          kind: "stream_done",
          frame: {
            type: "done",
            outcome: "done",
            committed: true,
            model: "alpha-4",
            thread: { id: "cht-stale-p1" },
            message: { id: "c61", from: "owner", text: "Cloud newer send B", at: iso(NOW + 40_000) },
            answer: { id: "c62", from: "buddy", text: "Cloud newer answer B", at: iso(NOW + 40_100), model: "alpha-4" },
            costSatang: 0,
          },
        });
        await flush();
      });
      expect(screen.getByText("Cloud newer send B")).toBeTruthy();
      expect(screen.getByText("Cloud newer answer B")).toBeTruthy();

      // Now deferred page 2 resolves confirming the original send -> clears unconfirmed, MUST NOT wipe Cloud newer send B / Cloud newer answer B!
      await act(async () => {
        resolveCloudPage2({
          status: 200,
          body: {
            thread: { id: "cht-stale-p1" },
            messages: [
              { id: "p0-1", from: "buddy", text: "Pre-send cloud", at: iso(NOW - 60_000) },
              { id: "p0-2", from: "owner", text: "Cloud original on page 2", at: iso(NOW - 10_000) },
              { id: "p0-3", from: "buddy", text: "Cloud original answer", at: iso(NOW - 9_000) },
            ],
            next: null,
          },
        });
        await flush();
      });
      expect(readCompanionDraft(cScope)).toBeNull();
      expect(screen.getByText("Cloud newer send B")).toBeTruthy();
      expect(screen.getByText("Cloud newer answer B")).toBeTruthy();
      cv.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("walks older pages when knownIds is empty on a brand-new thread with hasMorePages true so accepted sends on page 2 are not falsely restored", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    try {
      // 1. CloudChatPage with knownIds: [] and page 1 full (hasMorePages: true), saved send on page 2.
      const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-empty-known` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      const page1Cloud = Array.from({ length: 50 }, (_, idx) => ({
        id: `ek1-${idx + 1}`,
        from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
        text: `Busy newer cloud ${idx + 1}`,
        at: iso(NOW + idx * 100),
      }));
      const cClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-empty-known") {
            if (!r.query?.before) {
              return { status: 200, body: { thread: { id: "cht-empty-known" }, messages: page1Cloud, next: "ek1-1" } };
            }
            return {
              status: 200,
              body: {
                thread: { id: "cht-empty-known" },
                messages: [
                  { id: "ek0-1", from: "owner", text: "First message ever", at: iso(NOW - 10_000) },
                  { id: "ek0-2", from: "buddy", text: "First answer ever", at: iso(NOW - 9_000) },
                ],
                next: null,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => new Promise<CloudStreamReply>(() => {}),
      });
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "First message ever", knownIds: [] },
      });
      const cv = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-empty-known" title="EmptyKnown" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("");
      expect(readCompanionDraft(cScope)).toBeNull();
      cv.unmount();

      // 2. ManutThread with knownIds: [] and page 1 full (done: false), saved send on page 2.
      sessionStorage.clear();
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      const page1Manut: TestMessage[] = Array.from({ length: 30 }, (_, idx) => ({
        id: `m${31 + idx}`,
        from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
        text: `Busy newer manut ${31 + idx}`,
        at: iso(NOW + idx * 100),
      }));
      const { api: mApi } = makeStreamingApi();
      mApi.thread = vi.fn(async (_shop, _id, page) => {
        if (!page?.before) {
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: page1Manut, next: "m31" } };
        }
        return {
          status: 200,
          body: {
            thread: { id: "cht-1", segment: 1 },
            messages: [
              { id: "m1", from: "owner", text: "First manut ever", at: iso(NOW - 10_000) },
              { id: "m2", from: "buddy", text: "First manut reply", at: iso(NOW - 9_000) },
            ],
            next: null,
          },
        };
      });
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "First manut ever", knownIds: [] },
      });
      const mv = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");
      expect(readCompanionDraft(mScope)).toBeNull();
      mv.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retains unconfirmed in sessionStorage without falsely restoring or looping when 3 bounded pages still cannot prove absence (ManutThread & CloudChatPage)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    try {
      // 1. ManutThread: 3 pages all lack both the send and knownIds, with next still non-null on all 3.
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      const makeManutPage = (start: number): TestMessage[] =>
        Array.from({ length: 30 }, (_, idx) => ({
          id: `m${start + idx}`,
          from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
          text: `Flood manut ${start + idx}`,
          at: iso(NOW + (start + idx) * 100),
        }));
      let mThreadReads = 0;
      const { api: mApi } = makeStreamingApi();
      mApi.thread = vi.fn(async (_shop, _id, page) => {
        mThreadReads += 1;
        if (!page?.before) {
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: makeManutPage(91), next: "m91" } };
        }
        if (page.before === "m91") {
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: makeManutPage(61), next: "m61" } };
        }
        return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: makeManutPage(31), next: "m31" } };
      });
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "Beyond 3 pages manut", knownIds: ["cht-1/m1"] },
      });
      const mv = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      // Must retain unconfirmed in sessionStorage AND leave composer empty.
      expect(readCompanionDraft(mScope)).toEqual({
        text: "",
        unconfirmed: { text: "Beyond 3 pages manut", knownIds: ["cht-1/m1"] },
      });
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("");

      // Must NOT re-arm runaway polling timers or online/focus retry loops.
      const mReadsAfterScan = mThreadReads;
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(60_000);
        await flush();
      });
      expect(mThreadReads).toBe(mReadsAfterScan);
      mv.unmount();

      // 2. CloudChatPage: 3 pages all lack both the send and knownIds, with next still non-null on all 3.
      sessionStorage.clear();
      const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-beyond-3` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      const makeCloudPage = (prefix: string) =>
        Array.from({ length: 50 }, (_, idx) => ({
          id: `${prefix}-${idx + 1}`,
          from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
          text: `Flood cloud ${prefix} ${idx + 1}`,
          at: iso(NOW + idx * 100),
        }));
      let cThreadReads = 0;
      const cClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-beyond-3") {
            cThreadReads += 1;
            const before = r.query?.before;
            if (!before) {
              return { status: 200, body: { thread: { id: "cht-beyond-3" }, messages: makeCloudPage("p3"), next: "p3-1" } };
            }
            if (before === "p3-1") {
              return { status: 200, body: { thread: { id: "cht-beyond-3" }, messages: makeCloudPage("p2"), next: "p2-1" } };
            }
            return { status: 200, body: { thread: { id: "cht-beyond-3" }, messages: makeCloudPage("p1"), next: "p1-1" } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => new Promise<CloudStreamReply>(() => {}),
      });
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "Beyond 3 pages cloud", knownIds: ["p0-1"] },
      });
      const cv = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-beyond-3" title="Beyond3" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(readCompanionDraft(cScope)).toEqual({
        text: "",
        unconfirmed: { text: "Beyond 3 pages cloud", knownIds: ["p0-1"] },
      });
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("");

      const cReadsAfterScan = cThreadReads;
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        window.dispatchEvent(new Event("focus"));
        vi.advanceTimersByTime(60_000);
        await flush();
      });
      expect(cThreadReads).toBe(cReadsAfterScan);
      cv.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves both messages on two consecutive offline dropped sends in CloudChatPage without restoring accepted sends on ordinary reconnect or when already displayed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    try {
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };

      // 1. Two consecutive offline dropped sends (A then B) -> reconnect with neither saved -> BOTH A and B preserved, zero auto-send!
      const scope1 = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-double-drop` };
      let offline1 = false;
      let streamCalls1 = 0;
      const client1 = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-double-drop") {
            if (offline1) return { error: "offline" };
            return {
              status: 200,
              body: {
                thread: { id: "cht-double-drop" },
                messages: [{ id: "dd0", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => {
          streamCalls1 += 1;
          return { error: "offline" };
        },
      });
      const v1 = render(
        <CloudChatPage client={client1} workspace={WS_A} thread="cht-double-drop" title="DoubleDrop" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);

      // Phone goes offline: send A -> drops; send B -> drops.
      offline1 = true;
      const box1 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.change(box1, { target: { value: "Offline first question A" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      fireEvent.change(box1, { target: { value: "Offline second question B" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      expect(streamCalls1).toBe(2);

      // Phone comes back online with neither A nor B saved on the server; after B's 30s check, BOTH A and B are preserved!
      offline1 = false;
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await flush();
      });
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(streamCalls1).toBe(2);
      expect(box1.value).toBe("Offline first question A");
      expect(screen.getByText("Offline second question B")).toBeTruthy();
      expect(readCompanionDraft(scope1)).toEqual({
        text: "Offline first question A",
        paused: [{ text: "Offline second question B" }],
      });
      v1.unmount();

      // 2. Ordinary reconnect: single dropped send A that WAS accepted by the server -> NEVER restored into box or paused cards.
      sessionStorage.clear();
      const scope2 = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-single-ok` };
      let offline2 = false;
      let saved2 = false;
      const client2 = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-single-ok") {
            if (offline2) return { error: "offline" };
            return {
              status: 200,
              body: {
                thread: { id: "cht-single-ok" },
                messages: saved2
                  ? [
                      { id: "so0", from: "buddy", text: "Intro", at: iso(NOW - 60_000) },
                      { id: "so1", from: "owner", text: "Accepted single A", at: iso(NOW) },
                      { id: "so2", from: "buddy", text: "Answer for single A", at: iso(NOW + 50) },
                    ]
                  : [{ id: "so0", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => ({ error: "offline" }),
      });
      const v2 = render(
        <CloudChatPage client={client2} workspace={WS_A} thread="cht-single-ok" title="SingleOk" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      offline2 = true;
      const box2 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.change(box2, { target: { value: "Accepted single A" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      offline2 = false;
      saved2 = true;
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await flush();
      });
      expect(screen.getByText("Answer for single A")).toBeTruthy();
      expect(box2.value).toBe("");
      expect(screen.queryByTestId("cloud-chat-paused")).toBeNull();
      expect(readCompanionDraft(scope2)).toBeNull();
      v2.unmount();

      // 3. When A is ALREADY present in displayed messages before B fails, promoting B MUST NOT restore A into box or paused cards.
      sessionStorage.clear();
      const scope3 = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-already-shown` };
      let serverHasA3 = false;
      let streamNum3 = 0;
      let stopStreamCallbacks3: CloudStreamRequest | null = null;
      let resolveStopStream3!: (reply: CloudStreamReply) => void;
      const client3 = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-already-shown") {
            return {
              status: 200,
              body: {
                thread: { id: "cht-already-shown" },
                messages: serverHasA3
                  ? [
                      { id: "as0", from: "buddy", text: "Intro", at: iso(NOW - 60_000) },
                      { id: "as1", from: "owner", text: "Already displayed A", at: iso(NOW - 10_000) },
                      { id: "as2", from: "buddy", text: "Displayed reply A", at: iso(NOW - 9_000) },
                    ]
                  : [{ id: "as0", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          if (r.path === "/v1/web/chat/stop") return { status: 200, body: { delivered: true } };
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async (req) => {
          streamNum3 += 1;
          if (streamNum3 === 1) {
            stopStreamCallbacks3 = req;
            return new Promise<CloudStreamReply>((resolve) => {
              resolveStopStream3 = resolve;
            });
          }
          return { error: "offline" };
        },
      });
      writeCompanionDraft(scope3, {
        text: "",
        unconfirmed: { text: "Already displayed A", knownIds: ["as0"] },
      });
      const v3 = render(
        <CloudChatPage client={client3} workspace={WS_A} thread="cht-already-shown" title="AlreadyShown" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);

      // Start a turn, receive a delta, stop it uncommitted, then click Continue so `reconcile` loads `as1` ("Already displayed A") into displayed messages while `reloadUnconfirmedRef` still holds A.
      const box3 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.change(box3, { target: { value: "Stop turn X" } });
      fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
      await act(async () => {
        stopStreamCallbacks3?.onStart?.({ type: "start", requestId: "req-stop-x", model: "alpha-4", seenAt: iso(NOW) });
        stopStreamCallbacks3?.onDelta?.("Partial X");
        await flush();
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId("phone-stop"));
        resolveStopStream3({ kind: "stream_aborted" });
        await flush();
      });
      serverHasA3 = true;
      await act(async () => {
        fireEvent.click(screen.getByTestId("cloud-chat-continue"));
        await flush();
      });
      expect(screen.getByText("Already displayed A")).toBeTruthy();

      // Now send B offline -> B fails/drops -> A is ALREADY displayed, so A MUST NOT be restored into composer or paused cards!
      fireEvent.change(box3, { target: { value: "Second offline B" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      expect(box3.value).toBe("");
      expect(screen.queryByTestId("cloud-chat-paused")).toBeNull();
      expect(readCompanionDraft(scope3)).toMatchObject({
        text: "",
        unconfirmed: { text: "Second offline B" },
      });
      v3.unmount();

      // 4. Buffered mode: two consecutive unknown sends (A then B) preserve A as paused card while B stays in unconfirmed (without leaking B into storage.text).
      sessionStorage.clear();
      const scope4 = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-buf-double` };
      let bufOffline = false;
      const client4 = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-buf-double") {
            if (bufOffline) return { error: "offline" };
            return {
              status: 200,
              body: {
                thread: { id: "cht-buf-double" },
                messages: [{ id: "bd0", from: "buddy", text: "Intro", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          if (r.path === "/v1/web/chat/messages") return { status: 503, body: { error: "chat_unavailable" } };
          return { status: 200, body: {} };
        },
        forget: async () => true,
      });
      const v4 = render(
        <CloudChatPage client={client4} workspace={WS_A} thread="cht-buf-double" title="BufDouble" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);
      bufOffline = true;
      const box4 = screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel);
      fireEvent.change(box4, { target: { value: "Buffered first A" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      fireEvent.change(box4, { target: { value: "Buffered second B" } });
      await act(async () => {
        fireEvent.click(screen.getByLabelText(cloudReadsEn.send));
        await flush();
      });
      expect(readCompanionDraft(scope4)).toEqual({
        text: "",
        paused: [{ text: "Buffered first A" }],
        unconfirmed: { text: "Buffered second B", knownIds: ["bd0"] },
      });
      v4.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops unconfirmed matching at the pre-send knownIds boundary so older identical or file-only messages never drop an unsent message (unit, ManutThread.putOlder, CloudChatPage.earlier)", async () => {
    // 1. Unit checks: identical text or file-only message BEFORE a knownId must NOT match; identical text AFTER knownId still matches.
    expect(
      hasSavedUnconfirmedSend(
        [
          { id: "m1", from: "owner", text: "OK" },
          { id: "m2", from: "buddy", text: "Got it" },
        ],
        { text: "OK", knownIds: ["m2"] },
      ),
    ).toBe(false);
    expect(
      hasSavedUnconfirmedSend(
        [
          { id: "m1", from: "owner", text: "", file: { name: "old.png" } },
          { id: "m2", from: "buddy", text: "Saved old file" },
        ],
        { text: "", hadFile: true, knownIds: ["m2"] },
      ),
    ).toBe(false);
    expect(
      hasSavedUnconfirmedSend(
        [
          { id: "m1", from: "owner", text: "OK" },
          { id: "m2", from: "buddy", text: "Got it" },
          { id: "m3", from: "owner", text: "OK" },
        ],
        { text: "OK", knownIds: ["m2"] },
      ),
    ).toBe(true);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    const flush = async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    try {
      // 2. ManutThread: older page loaded via Show earlier messages (`putOlder`) holds an earlier "OK" before knownId `cht-1/m60`.
      const mScope = { person: WS_A.you!, workspace: WS_A.id };
      const page1Manut: TestMessage[] = Array.from({ length: 30 }, (_, idx) => ({
        id: `m${31 + idx}`,
        from: idx % 2 === 0 ? ("owner" as const) : ("buddy" as const),
        text: `Recent manut ${31 + idx}`,
        at: iso(NOW - (30 - idx) * 1000),
      }));
      const olderManut: TestMessage[] = [
        { id: "m1", from: "owner", text: "OK", at: iso(NOW - 120_000) },
        { id: "m2", from: "buddy", text: "Old reply", at: iso(NOW - 119_000) },
      ];
      const { api: mApi } = makeStreamingApi();
      mApi.thread = vi.fn(async (_shop, _id, page) => {
        if (!page?.before) {
          return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: page1Manut, next: "m31" } };
        }
        return { status: 200, body: { thread: { id: "cht-1", segment: 1 }, messages: olderManut, next: null } };
      });
      writeCompanionDraft(mScope, {
        text: "",
        unconfirmed: { text: "OK", knownIds: ["cht-1/m60"] },
      });
      const mv = render(
        <ManutThread s={appEn} api={mApi} shops={[WS_A]} needs={EMPTY_NEEDS} answered={new Map()} busy={null} live onAnswer={vi.fn()} onPassedOn={vi.fn()} now={NOW} />,
      );
      await act(flush);

      // Load older page containing pre-boundary "OK" -> MUST NOT falsely drop `unconfirmed`!
      await act(async () => {
        fireEvent.click(screen.getByTestId("companion-earlier"));
        await flush();
      });
      expect(readCompanionDraft(mScope)).toEqual({
        text: "",
        unconfirmed: { text: "OK", knownIds: ["cht-1/m60"] },
      });
      // At 30s, the unsent "OK" is restored into the composer box instead of lost.
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: appEn.companion.messageLabel }).value).toBe("OK");
      mv.unmount();

      // 3. CloudChatPage: older page loaded via Show earlier messages (`earlier`) holds an earlier "OK" before knownId `c2`.
      sessionStorage.clear();
      const cScope = { person: WS_A.you!, workspace: `${WS_A.id}:thread:cht-boundary` };
      const keepWords = { you: "You", manut: "Manut", gaveTo: (who: string) => `Gave to ${who}` };
      const cClient = cloudClient({
        send: async (r: CloudRequest): Promise<CloudReply> => {
          if (r.path === "/v1/web/chat/threads/cht-boundary") {
            if (!r.query?.before) {
              return {
                status: 200,
                body: {
                  thread: { id: "cht-boundary" },
                  messages: [{ id: "c2", from: "buddy", text: "Latest reply", at: iso(NOW - 10_000) }],
                  next: "c2",
                },
              };
            }
            return {
              status: 200,
              body: {
                thread: { id: "cht-boundary" },
                messages: [{ id: "c1", from: "owner", text: "OK", at: iso(NOW - 60_000) }],
                next: null,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        sendStream: async () => new Promise<CloudStreamReply>(() => {}),
      });
      writeCompanionDraft(cScope, {
        text: "",
        unconfirmed: { text: "OK", knownIds: ["c2"] },
      });
      const cv = render(
        <CloudChatPage client={cClient} workspace={WS_A} thread="cht-boundary" title="Boundary" w={cloudReadsEn} s={phoneStrings()} manut="Manut" now={NOW} offline={null} keepWords={keepWords} reason="open" ended={vi.fn()} />,
      );
      await act(flush);

      await act(async () => {
        fireEvent.click(screen.getByTestId("cloud-earlier"));
        await flush();
      });
      expect(readCompanionDraft(cScope)).toEqual({
        text: "",
        unconfirmed: { text: "OK", knownIds: ["c2"] },
      });
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await flush();
      });
      expect(screen.getByLabelText<HTMLTextAreaElement>(cloudReadsEn.replyLabel).value).toBe("OK");
      cv.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
