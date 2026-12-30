// @vitest-environment jsdom
// Desktop long-chat controls: pure context fullness math (own-key & Connected), secret-masked summary input,
// explicit user-triggered "Make shorter" (never automatic, Stop/error/PII-guard safe), "Start clean", and 5-locale parity.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import type { Bot, ChatOpenResult } from "../lib/protocol";
import * as runtime from "../runtime";
import { MAX_CHAT_TEXT, MAX_THREAD_MESSAGES } from "../runtime/http/chat";
import {
  failureSaid,
  SEND_BYTES,
  SEND_MAX_MESSAGES,
  setAiChoice,
  type KeyEvent,
  type OwnKeyHost,
} from "../runtime/ownKey";
import { getStore, type ChatItem } from "../state/store";
import { getCarried, setCarryStorage } from "./box/carry";
import { clearFreeGeminiPii } from "./keyBox/FreeGeminiPiiCard";
import {
  buildShortenInput,
  buildSummaryContext,
  connectedContextFullness,
  LONG_CHAT_SHOW_PCT,
  ownKeyContextFullness,
  shouldShowLongChat,
} from "./longChat";
import { LongChatBar } from "./LongChatBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 31, 9, 0);
const S = NOW / 1000;
const FAKE_KEY = ["sk", "FAKE0000000000000000TEST"].join("-");
const flushMicrotasks = async () => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

type Row = ChatOpenResult["messages"][number];
const userRow = (id: string, text: string, n: number): Row => ({ id, role: "user", text, ts: S + n });
const botRow = (id: string, text: string, n: number): Row => ({ id, role: "assistant", text, ts: S + n });

const makeBot = (name = "buddy", provider = "openai"): Bot => ({
  name,
  display_name: "Manut",
  description: "",
  is_default: name === "buddy",
  model: "gpt-4.1",
  provider,
  status: "online",
  running: false,
});

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

describe("pure context fullness calculations", () => {
  it("computes own-key fullness from bytes and message count with zero fake tokens", () => {
    const empty = ownKeyContextFullness([]);
    expect(empty).toMatchObject({
      kind: "own_key",
      pct: 0,
      usedBytes: 0,
      maxBytes: SEND_BYTES,
      usedMessages: 0,
      maxMessages: SEND_MAX_MESSAGES,
      trimmed: false,
    });
    expect(shouldShowLongChat(empty)).toBe(false);

    // Short chat: 2 messages, tiny size -> stays hidden (zero clutter).
    const short = ownKeyContextFullness([
      { id: "seed-0", role: "assistant", text: "Hello!" },
      { id: "u1", role: "user", text: "Hi" },
      { id: "a1", role: "assistant", text: "Hello there" },
    ]);
    expect(short.usedMessages).toBe(2);
    expect(short.pct).toBeLessThan(LONG_CHAT_SHOW_PCT);
    expect(shouldShowLongChat(short)).toBe(false);

    // Byte-driven fullness: 4 messages totaling 90,000 bytes (60% of 150,000).
    const chunk = "a".repeat(22_500);
    const byBytes = ownKeyContextFullness([
      { id: "u1", role: "user", text: chunk },
      { id: "a1", role: "assistant", text: chunk },
      { id: "u2", role: "user", text: chunk },
      { id: "a2", role: "assistant", text: chunk },
    ]);
    expect(byBytes.pct).toBe(60);
    expect(byBytes.usedBytes).toBe(90_000);
    expect(byBytes.usedMessages).toBe(4);
    expect(byBytes.trimmed).toBe(false);
    expect(shouldShowLongChat(byBytes)).toBe(true);

    // Message-driven fullness: 30 turns (60 messages / 100 = 60%) with tiny messages.
    const manyShort = Array.from({ length: 30 }, (_, idx) => [
      { id: `u${idx}`, role: "user" as const, text: `q${idx}` },
      { id: `a${idx}`, role: "assistant" as const, text: `a${idx}` },
    ]).flat();
    const byMsgs = ownKeyContextFullness(manyShort);
    expect(byMsgs.pct).toBe(60);
    expect(byMsgs.usedMessages).toBe(60);
    expect(byMsgs.trimmed).toBe(false);
    expect(shouldShowLongChat(byMsgs)).toBe(true);

    // Over budget (> 100 messages): clamped at 100% and marked trimmed.
    const overMsgs = Array.from({ length: 52 }, (_, idx) => [
      { id: `u${idx}`, role: "user" as const, text: `q${idx}` },
      { id: `a${idx}`, role: "assistant" as const, text: `a${idx}` },
    ]).flat();
    const full = ownKeyContextFullness(overMsgs);
    expect(full.pct).toBe(100);
    expect(full.trimmed).toBe(true);
    expect(shouldShowLongChat(full)).toBe(true);

    // Excludes failed/omitted/declined/PII-cancelled turns consistently with ownKeyWindowCutoffId.
    const filtered = ownKeyContextFullness([
      { id: "u-ok", role: "user", text: "a".repeat(50_000) },
      { id: "a-ok", role: "assistant", text: "b".repeat(10_000) },
      { id: "u-fail", role: "user", text: "x".repeat(50_000) },
      { id: "a-fail", role: "assistant", text: "err", excluded: true },
      { id: "u-dec", role: "user", text: "y".repeat(50_000) },
      { id: "a-dec", role: "assistant", text: failureSaid("declined", "openai") },
    ]);
    expect(filtered.usedMessages).toBe(2);
    expect(filtered.usedBytes).toBe(60_000);
    expect(filtered.pct).toBe(40);
  });

  it("computes Connected chat fullness from message count against MAX_THREAD_MESSAGES", () => {
    expect(MAX_THREAD_MESSAGES).toBe(1_000);
    const short = connectedContextFullness(12);
    expect(short).toMatchObject({
      kind: "connected",
      pct: 1,
      usedMessages: 12,
      maxMessages: MAX_THREAD_MESSAGES,
      trimmed: false,
    });
    expect(shouldShowLongChat(short)).toBe(false);

    const filling = connectedContextFullness(600);
    expect(filling).toMatchObject({
      kind: "connected",
      pct: 60,
      usedMessages: 600,
      maxMessages: 1_000,
      trimmed: false,
    });
    expect(shouldShowLongChat(filling)).toBe(true);

    const atCap = connectedContextFullness(1_000);
    expect(atCap).toMatchObject({ pct: 100, trimmed: true });
    expect(shouldShowLongChat(atCap)).toBe(true);
  });

  it("masks secrets BEFORE bounding summary input and keeps Connected prompts within MAX_CHAT_TEXT", () => {
    const items: ChatItem[] = [
      { kind: "user", id: "u1", ts: S + 1, text: `Use key ${FAKE_KEY} to check orders` },
      { kind: "assistant", id: "a1", ts: S + 2, text: `Checked with ${FAKE_KEY}. ${"detail ".repeat(2000)}` },
      { kind: "user", id: "u2", ts: S + 3, text: "Ship order #412 tomorrow" },
      { kind: "assistant", id: "a2", ts: S + 4, text: "Order #412 is packed and ready." },
    ];
    const ownInput = buildShortenInput(items, { mode: "own_key" });
    expect(ownInput).not.toBeNull();
    expect(ownInput!.prompt).not.toContain(FAKE_KEY);
    expect(ownInput!.prompt).toContain("Order #412 is packed and ready.");

    const connInput = buildShortenInput(items, { mode: "connected" });
    expect(connInput).not.toBeNull();
    expect(connInput!.prompt).not.toContain(FAKE_KEY);
    expect([...connInput!.prompt].length).toBeLessThanOrEqual(MAX_CHAT_TEXT);

    const ctx = buildSummaryContext("Weekly orders", `Key ${FAKE_KEY} summary: ship #412`);
    expect(ctx).not.toContain(FAKE_KEY);
    expect(ctx).toContain("ship #412");
  });
});

describe("LongChatBar UI, explicit Make shorter, and Start clean", () => {
  let host: HTMLDivElement;
  let root: Root;
  const store = getStore();

  beforeEach(() => {
    setLang("en");
    localStorage.clear();
    setCarryStorage(memStorage());
    setAiChoice({ runtime: "own", provider: "openai" });
    store.dispatch({ type: "conn", status: "open" });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearFreeGeminiPii("buddy");
    for (const k of ["buddy", "fold:buddy:t1", "fold:buddy:fresh-1"]) {
      store.dispatch({ type: "chat.forget", bot: k });
    }
    store.dispatch({ type: "bots", bots: [] });
    setAiChoice({ runtime: "auto", provider: "openai" });
    setCarryStorage(null);
    setLang("en");
    localStorage.clear();
    vi.restoreAllMocks();
  });

  function openLongOwnKeyChat(botKey = "buddy") {
    const chunk = "a".repeat(30_000);
    const messages: Row[] = [
      userRow("u1", `Secret ${FAKE_KEY} ${chunk}`, 1),
      botRow("a1", chunk, 2),
      userRow("u2", chunk, 3),
      botRow("a2", "Summary-worthy decision: use PromptPay QR", 4),
    ];
    act(() => {
      store.dispatch({ type: "bots", bots: [makeBot("buddy", "openai")] });
      store.dispatch({
        type: "chat.opened",
        bot: botKey,
        res: { session_id: `s-${botKey}`, messages, running: false, model: "gpt-4.1", provider: "openai", reasoning: "" },
        now: NOW,
      });
    });
  }

  it("renders nothing on empty/short chats and NEVER auto-calls AI when fullness crosses thresholds", () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    const ownKeyChat = vi.fn();
    const fakeHost: Partial<OwnKeyHost> = { ownKeyChat: ownKeyChat as OwnKeyHost["ownKeyChat"] };

    act(() => {
      store.dispatch({ type: "bots", bots: [makeBot("buddy", "openai")] });
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: {
          session_id: "s-buddy",
          messages: [userRow("u1", "Hi", 1), botRow("a1", "Hello", 2)],
          running: false,
          model: "gpt-4.1",
          provider: "openai",
          reasoning: "",
        },
        now: NOW,
      });
    });
    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "openai")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={vi.fn()}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="long-chat-bar"]')).toBeNull();
    expect(ownKeyChat).not.toHaveBeenCalled();

    // Now open a 60%+ full chat: indicator appears, still ZERO automatic AI calls!
    openLongOwnKeyChat("buddy");
    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "openai")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={vi.fn()}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );
    const pill = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]');
    expect(pill).not.toBeNull();
    expect(pill!.textContent).toContain("%");
    expect(pill!.textContent?.toLowerCase()).not.toContain("token");
    expect(ownKeyChat).not.toHaveBeenCalled();
  });

  it("shows explicit AI-call disclosure on Make shorter, runs only on click, masks secrets, and opens a fresh clean chat leaving the original intact", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    openLongOwnKeyChat("buddy");
    const sentPrompts: string[] = [];
    const ownKeyChat = vi.fn(async (_provider, _system, lines, onEvent: (ev: KeyEvent) => void) => {
      sentPrompts.push(lines.map((l: { text: string }) => l.text).join("\n"));
      queueMicrotask(() => {
        onEvent({ event: "delta", text: "Key decision: use PromptPay QR." });
        onEvent({ event: "done" });
      });
      return 42;
    });
    const fakeHost: Partial<OwnKeyHost> = {
      ownKeyChat: ownKeyChat as OwnKeyHost["ownKeyChat"],
      ownKeyStop: vi.fn(async () => undefined),
      ownKeyConnections: vi.fn(async () => []),
    };
    const onOpenFreshWithSummary = vi.fn(async (summary: string) => {
      const chipText = buildSummaryContext("Manut", summary);
      return { thread: "fresh-1", chipText };
    });
    const onStartClean = vi.fn();

    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "openai")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={onStartClean}
          onOpenFreshWithSummary={onOpenFreshWithSummary}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );

    // Open menu
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    const shortenBtn = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!;
    const cleanBtn = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-start-clean"]')!;
    expect(shortenBtn).not.toBeNull();
    expect(cleanBtn).not.toBeNull();
    // Explicit disclosure that Make shorter uses an AI call
    const menuText = host.querySelector('[data-testid="long-chat-menu"]')!.textContent ?? "";
    expect(menuText.toLowerCase()).toMatch(/ai call|uses ai/);
    expect(ownKeyChat).not.toHaveBeenCalled();

    // Start clean triggers immediately without calling AI
    act(() => cleanBtn.click());
    expect(onStartClean).toHaveBeenCalledTimes(1);
    expect(ownKeyChat).not.toHaveBeenCalled();

    // Re-open menu and click Make shorter
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });

    expect(ownKeyChat).toHaveBeenCalledTimes(1);
    expect(sentPrompts[0]).not.toContain(FAKE_KEY);
    expect(onOpenFreshWithSummary).toHaveBeenCalledWith("Key decision: use PromptPay QR.");
    // Original chat messages are still completely intact
    expect(store.getState().chats.buddy.items.length).toBe(4);
  });

  it("supports Stop, error handling, and free-Gemini PII guard cleanly with zero lost words", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    setAiChoice({ runtime: "own", provider: "gemini" });
    const chunk = "a".repeat(30_000);
    act(() => {
      store.dispatch({ type: "bots", bots: [makeBot("buddy", "gemini")] });
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: {
          session_id: "s-buddy",
          messages: [
            userRow("u1", chunk, 1),
            botRow("a1", chunk, 2),
            userRow("u2", `Call me at 081-234-5678 ${chunk}`, 3),
            botRow("a2", "Noted.", 4),
          ],
          running: false,
          model: "gemini-2.5-flash",
          provider: "gemini",
          reasoning: "",
        },
        now: NOW,
      });
    });

    const ownKeyChat = vi.fn(async () => 7);
    const ownKeyStop = vi.fn(async () => undefined);
    const fakeHost: Partial<OwnKeyHost> = {
      ownKeyChat,
      ownKeyStop,
      ownKeyConnections: vi.fn(async () => [
        {
          id: "gemini",
          provider: "gemini",
          label: "Gemini Free",
          freeTier: true,
          keyTier: "free" as const,
          addedAt: "2026-12-01",
          limit: { mode: "follow_key" as const },
          tryout: null,
          kept: true,
        },
      ]),
    };
    const onOpenFreshWithSummary = vi.fn();

    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "gemini")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={onOpenFreshWithSummary}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    // Free-Gemini PII guard holds the send until the person confirms or cancels.
    expect(ownKeyChat).not.toHaveBeenCalled();
    await act(async () => {
      clearFreeGeminiPii("buddy");
      await flushMicrotasks();
    });
    expect(ownKeyChat).not.toHaveBeenCalled();
    expect(onOpenFreshWithSummary).not.toHaveBeenCalled();
    expect(store.getState().chats.buddy.items.length).toBe(4);
    expect(getCarried("fold:buddy:fresh-1")).toHaveLength(0);

    // Now test Stop while an own-key summary is streaming (with paid OpenAI key).
    setAiChoice({ runtime: "own", provider: "openai" });
    const streamingHost: Partial<OwnKeyHost> = {
      ownKeyChat: vi.fn(async () => 99) as OwnKeyHost["ownKeyChat"],
      ownKeyStop,
      ownKeyConnections: vi.fn(async () => []),
    };
    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "openai")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={onOpenFreshWithSummary}
          ownKeyHost={() => streamingHost as OwnKeyHost}
        />,
      ),
    );
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    const stopBtn = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten-stop"]');
    expect(stopBtn).not.toBeNull();
    await act(async () => {
      stopBtn!.click();
      await flushMicrotasks();
    });
    expect(ownKeyStop).toHaveBeenCalledWith(99);
    expect(onOpenFreshWithSummary).not.toHaveBeenCalled();
  });

  it("disables Make shorter while streaming or offline, and renders clean 5-locale copy with no Thai particles or em-dashes", () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    openLongOwnKeyChat("buddy");
    const renderWith = (running: boolean, offline: boolean) =>
      act(() =>
        root.render(
          <LongChatBar
            chatKey="buddy"
            bot={makeBot("buddy", "openai")}
            running={running}
            offline={offline}
            helped={false}
            onStartClean={vi.fn()}
            onOpenFreshWithSummary={vi.fn()}
          />,
        ),
      );

    renderWith(true, false);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    expect(host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.disabled).toBe(true);

    renderWith(false, true);
    expect(host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.disabled).toBe(true);

    renderWith(false, false);
    for (const lang of ["en", "th", "ja", "ko", "zh"] as const) {
      setLang(lang);
      renderWith(false, false);
      const barText = host.querySelector('[data-testid="long-chat-bar"]')!.textContent ?? "";
      expect(barText.trim().length, lang).toBeGreaterThan(0);
      expect(barText, lang).not.toMatch(/\{\w+\}/);
      expect(barText, lang).not.toContain("\u2014");
      if (lang === "th") {
        expect(barText).not.toMatch(/(ค่ะ|คะ|ครับ)/);
      }
      expect(t("chat.long.shorten"), lang).toBeTruthy();
      expect(t("chat.long.startClean"), lang).toBeTruthy();
    }
  });
});
