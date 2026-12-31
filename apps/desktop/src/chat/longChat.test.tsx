// @vitest-environment jsdom
// Desktop long-chat controls: pure context fullness math (own-key & Connected), secret-masked summary input,
// explicit user-triggered "Make shorter" (never automatic, Stop/error/PII-guard safe), "Start clean", and 5-locale parity.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftGen, raiseDraftGen, resetDraftShop, setDraftShop, shopOf } from "../app/draftScope";
import { DICT, LANGS, setLang, t } from "../i18n";
import type { Bot, BridgeEvent, ChatOpenResult } from "../lib/protocol";
import * as runtime from "../runtime";
import { answerText, MAX_CHAT_TEXT, MAX_THREAD_MESSAGES } from "../runtime/http/chat";
import {
  failureSaid,
  SEND_BYTES,
  SEND_MAX_MESSAGES,
  setAiChoice,
  type KeyEvent,
  type OwnKeyHost,
} from "../runtime/ownKey";
import { getStore, type ChatItem } from "../state/store";
import { ALL_CTX_HEAD_TEMPLATES, ALL_NOTE_LINE_PREFIXES, getCarried, setCarryStorage } from "./box/carry";
import { clearFreeGeminiPii } from "./keyBox/FreeGeminiPiiCard";
import { stripMessageForFreeTier } from "./keyBox/freeGeminiGuard";
import {
  buildShortenInput,
  buildSummaryContext,
  connectedContextFullness,
  LONG_CHAT_SHOW_PCT,
  ownKeyContextFullness,
  shouldShowLongChat,
} from "./longChat";
import { LongChatBar, openFreshChatWithSummary } from "./LongChatBar";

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

  it("masks secrets BEFORE bounding summary input, preserves turn boundaries (count > 1 and \\n\\n separators), and keeps Connected prompts within MAX_CHAT_TEXT", () => {
    const items: ChatItem[] = [
      { kind: "user", id: "u1", ts: S + 1, text: `Use key ${FAKE_KEY} to check orders` },
      { kind: "assistant", id: "a1", ts: S + 2, text: `Checked with ${FAKE_KEY}. ${"detail ".repeat(2000)}` },
      { kind: "user", id: "u2", ts: S + 3, text: "Ship order #412 tomorrow" },
      { kind: "assistant", id: "a2", ts: S + 4, text: "Order #412 is packed and ready." },
    ];
    const ownInput = buildShortenInput(items, { mode: "own_key" });
    expect(ownInput).not.toBeNull();
    expect(ownInput!.count).toBe(4);
    expect(ownInput!.prompt).not.toContain(FAKE_KEY);
    expect(ownInput!.prompt).toContain("User: Ship order #412 tomorrow\n\nManut: Order #412 is packed and ready.");

    const connInput = buildShortenInput(items, { mode: "connected" });
    expect(connInput).not.toBeNull();
    expect(connInput!.count).toBe(4);
    expect(connInput!.prompt).not.toContain(FAKE_KEY);
    expect(connInput!.prompt).toContain("User: Ship order #412 tomorrow\n\nManut: Order #412 is packed and ready.");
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
    for (const k of ["buddy", "fold:buddy:t1", "fold:buddy:t-orig", "fold:buddy:scratch-1", "fold:buddy:fresh-1"]) {
      store.dispatch({ type: "chat.forget", bot: k });
    }
    store.dispatch({ type: "bots", bots: [] });
    resetDraftShop();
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
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });

    expect(ownKeyChat).toHaveBeenCalledTimes(1);
    expect(sentPrompts[0]).not.toContain(FAKE_KEY);
    expect(onOpenFreshWithSummary).toHaveBeenCalledWith("Key decision: use PromptPay QR.", true);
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

    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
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

    const paidChecks: Record<"en" | "th" | "ja" | "ko" | "zh", RegExp> = {
      en: /1 paid ai call/i,
      th: /แบบมีค่าใช้จ่าย.*1 ครั้ง/,
      ja: /有料.*1 回/,
      ko: /유료.*1회/,
      zh: /1 次付费 AI 调用/,
    };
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
      expect(t("chat.long.shortenTip"), lang).toMatch(paidChecks[lang]);
      expect(t("chat.long.shortenNote"), lang).toMatch(paidChecks[lang]);
      expect(t("chat.long.shortenTipConnected"), lang).toMatch(paidChecks[lang]);
      expect(t("chat.long.shortenNoteConnected"), lang).toMatch(paidChecks[lang]);
      expect(host.querySelector('[data-testid="long-chat-shorten-note"]')!.textContent ?? "", lang).toMatch(paidChecks[lang]);
    }
  });

  it("blocks same-tick double-click re-entrancy, resolves active provider in auto mode, keeps single >150KB turns eligible, and restores focus on Escape", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    // 1. Auto mode with active Free-Gemini route while choice.provider is "openai" must resolve "gemini" and trigger Free-Gemini PII guard!
    setAiChoice({ runtime: "auto", provider: "openai" });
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
    const ownKeyChat = vi.fn(async () => 77);
    const fakeHost: Partial<OwnKeyHost> = {
      ownKeyChat,
      ownKeyStop: vi.fn(async () => undefined),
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
    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "gemini")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={vi.fn()}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    // Must pause at Free-Gemini PII guard and NEVER call openai!
    expect(ownKeyChat).not.toHaveBeenCalled();
    clearFreeGeminiPii("buddy");
    await act(async () => {
      await flushMicrotasks();
    });

    // 2. Same-tick double-click re-entrancy guard: only 1 AI call starts.
    setAiChoice({ runtime: "own", provider: "openai" });
    const slowChat = vi.fn(async () => 88);
    const slowHost: Partial<OwnKeyHost> = {
      ownKeyChat: slowChat,
      ownKeyStop: vi.fn(async () => undefined),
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
          onOpenFreshWithSummary={vi.fn()}
          ownKeyHost={() => slowHost as OwnKeyHost}
        />,
      ),
    );
    const btn = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!;
    await act(async () => {
      btn.click();
      btn.click();
      await flushMicrotasks();
    });
    expect(slowChat).toHaveBeenCalledTimes(1);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten-stop"]')!.click());

    // 3. Escape while focus is inside lc-menu restores focus to toggle button.
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!;
    const shortenInMenu = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!;
    shortenInMenu.focus();
    expect(document.activeElement).toBe(shortenInMenu);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(host.querySelector('[data-testid="long-chat-menu"]')).toBeNull();
    expect(document.activeElement).toBe(toggle);

    // 4. Single >150KB turn (usedMessages === 0, totalMessages === 2, trimmed === true) keeps Make shorter enabled!
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: {
          session_id: "s-buddy",
          messages: [userRow("u-huge", "x".repeat(160_000), 1), botRow("a-huge", "Short reply", 2)],
          running: false,
          model: "gpt-4.1",
          provider: "openai",
          reasoning: "",
        },
        now: NOW,
      });
    });
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    expect(host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.disabled).toBe(false);
  });

  it("Connected Make shorter never mutates original thread, interrupts on Stop, excludes 401 re-hold, surfaces atCap/create errors, and guards openFreshChatWithSummary after await", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("http");
    setDraftShop("shop-a");
    store.dispatch({ type: "shops", list: [{ id: "shop-a", name: "Shop A", owner: "K", role: "owner" }], current: "shop-a", left: [] });
    const bot = makeBot("buddy", "connected");
    const origKey = "fold:buddy:t-orig";
    act(() => {
      store.dispatch({ type: "bots", bots: [bot] });
      store.dispatch({
        type: "chat.opened",
        bot: origKey,
        res: {
          session_id: "t-orig",
          messages: [userRow("u1", "Keep original untouched", 1), botRow("a1", "Decision: ship Friday", 2)],
          running: false,
          model: "",
          provider: "",
          reasoning: "",
        },
        now: NOW,
      });
    });

    // 1. Non-cap Connected summarize: must create an isolated away thread (never call threadSend/sendAway on t-orig!)
    let bridgeListener: ((ev: { event: string; bot: string; session?: string; text?: string }) => void) | null = null;
    vi.spyOn(store.actions, "onBridgeEvent").mockImplementation((fn) => {
      bridgeListener = fn as typeof bridgeListener;
      return () => {
        if (bridgeListener === fn) bridgeListener = null;
      };
    });
    const newThreadSpy = vi.spyOn(store.actions, "newThread").mockImplementation(async (_bot, away) => {
      return away ? "scratch-1" : "fresh-1";
    });
    const sendAwaySpy = vi.spyOn(store.actions, "sendAway").mockResolvedValue(null);
    const threadSendSpy = vi.spyOn(store.actions, "threadSend").mockImplementation(async (_bot, thread, _text, _how, _mayGive, _opts) => {
      bridgeListener?.({ event: "message", bot: "buddy", session: thread, text: "Ship Friday summary." });
      return null;
    });
    const threadInterruptSpy = vi.spyOn(store.actions, "threadInterrupt").mockResolvedValue();
    const removeThreadSpy = vi.spyOn(store.actions, "removeThread").mockResolvedValue();
    const onOpenFresh = vi.fn(async () => "fresh-1");

    const row600 = {
      thread: "t-orig",
      title: "Original chat",
      cwd: "",
      started_at: S,
      last: S + 10,
      running: false,
      needs: false,
      message_count: 600,
      kind: "chat" as const,
    };

    act(() =>
      root.render(
        <LongChatBar
          chatKey={origKey}
          bot={bot}
          thread="t-orig"
          threadRow={row600}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={onOpenFresh}
        />,
      ),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });

    expect(sendAwaySpy).not.toHaveBeenCalled();
    expect(newThreadSpy).toHaveBeenCalledWith("buddy", true, "Summary of Original chat");
    expect(threadSendSpy).toHaveBeenCalledTimes(1);
    expect(threadSendSpy.mock.calls[0][1]).toBe("scratch-1");
    expect(threadSendSpy.mock.calls[0][1]).not.toBe("t-orig");
    expect(threadSendSpy.mock.calls[0][5]).toEqual({ noRehold: true });
    expect(onOpenFresh).toHaveBeenCalledWith("Ship Friday summary.", false);
    expect(store.getState().chats[origKey].items).toHaveLength(2);
    // Connected shorten note discloses both the paid AI call and that the helper summary chat stays removable in the chat list.
    expect(t("chat.long.shortenNoteConnected")).toContain("helper summary chat");
    expect(t("chat.long.shortenNoteConnected")).toContain("remove");

    // 2. Stop during Connected summarize MUST call threadInterrupt on the scratch thread and leave original untouched.
    let resolvePendingSend!: (v: { error: string } | null) => void;
    threadSendSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePendingSend = resolve;
        }),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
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
    expect(threadInterruptSpy).toHaveBeenCalledWith("buddy", "scratch-1");
    resolvePendingSend(null);
    await act(async () => {
      await flushMicrotasks();
    });

    // 3. atCap (1000 messages) error must surface visibly (not self-cancel by switching chatKey!) and clean up scratch thread.
    const rowAtCap = { ...row600, message_count: MAX_THREAD_MESSAGES };
    threadSendSpy.mockResolvedValueOnce({ error: "Too many chats right now." });
    act(() =>
      root.render(
        <LongChatBar
          chatKey={origKey}
          bot={bot}
          thread="t-orig"
          threadRow={rowAtCap}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={onOpenFresh}
        />,
      ),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    expect(removeThreadSpy).toHaveBeenCalledWith("buddy", "scratch-1");
    expect(host.querySelector('[data-testid="long-chat-status"]')?.textContent).toContain("Too many chats right now.");

    // 4. openFreshChatWithSummary returning null must surface an explicit error instead of silently closing.
    newThreadSpy.mockResolvedValueOnce("scratch-1");
    threadSendSpy.mockImplementationOnce(async (_bot, thread) => {
      bridgeListener?.({ event: "message", bot: "buddy", session: thread, text: "Ready summary" });
      return null;
    });
    newThreadSpy.mockResolvedValueOnce(null);
    act(() =>
      root.render(
        <LongChatBar
          chatKey={origKey}
          bot={bot}
          thread="t-orig"
          threadRow={row600}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
        />,
      ),
    );
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    expect(host.querySelector('[data-testid="long-chat-status"]')?.textContent).toContain(t("chat.long.shortenFailed"));

    // 5. Post-await guard in openFreshChatWithSummary: sign-out or workspace switch during await newThread must abort without leaking carry or system.note!
    let resolveNew!: (id: string | null) => void;
    newThreadSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNew = resolve;
        }),
    );
    const beforeGen = draftGen();
    const beforeShop = shopOf();
    const openPromise = openFreshChatWithSummary("buddy", "Original chat", "Private summary", "t-orig", {
      gen: beforeGen,
      shop: beforeShop,
    });
    raiseDraftGen();
    setDraftShop("shop-b");
    resolveNew("fresh-leaked");
    const result = await openPromise;
    expect(result).toBeNull();
    expect(getCarried("fold:buddy:fresh-leaked")).toHaveLength(0);
    expect(store.getState().chats["fold:buddy:fresh-leaked"]?.items ?? []).toHaveLength(0);
  });

  it("K: free Gemini Make shorter strips carried context and quotes from each entry BEFORE adding labels, and refuses to send when nothing remains", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    setAiChoice({ runtime: "own", provider: "gemini" });
    const pad = "a".repeat(25_000);
    const carriedCtx = `${t("carry.ctx.head", { title: "Secret Payroll Chat" })}\nConfidential salary numbers for Q4`;
    const carriedQuote = `> Private quoted contract clause\n${t("carry.noteLine", { note: "Internal legal remark" })}`;
    const combinedUserMsg = `${carriedCtx}\n\n${carriedQuote}\n\nSummarize the public roadmap ${pad}`;

    act(() => {
      store.dispatch({ type: "bots", bots: [makeBot("buddy", "gemini")] });
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: {
          session_id: "s-buddy",
          messages: [
            userRow("u1", combinedUserMsg, 1),
            botRow("a1", `Roadmap notes ${pad}`, 2),
          ],
          running: false,
          model: "gemini-2.5-flash",
          provider: "gemini",
          reasoning: "",
        },
        now: NOW,
      });
    });

    const sentPrompts: string[] = [];
    const ownKeyChat = vi.fn(async (_provider: string, _system: string, msgs: readonly { text: string }[], onEvent: (ev: KeyEvent) => void) => {
      sentPrompts.push(msgs.map((m) => m.text).join("\n"));
      onEvent({ event: "delta", text: "Public roadmap summary" });
      onEvent({ event: "done" });
      return 1;
    });
    const fakeHost: Partial<OwnKeyHost> = {
      ownKeyChat,
      ownKeyStop: vi.fn(async () => {}),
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

    const onOpenFresh = vi.fn(async () => "fresh-free-1");
    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "gemini")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={onOpenFresh}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });

    // 1. Sent prompt MUST keep the user's own public text and MUST NOT leak carried context or quotes!
    expect(ownKeyChat).toHaveBeenCalledTimes(1);
    expect(sentPrompts[0]).toContain("Summarize the public roadmap");
    expect(sentPrompts[0]).not.toContain("Secret Payroll Chat");
    expect(sentPrompts[0]).not.toContain("Confidential salary numbers");
    expect(sentPrompts[0]).not.toContain("Private quoted contract clause");
    expect(sentPrompts[0]).not.toContain("Internal legal remark");

    // 2. A chat whose messages consist ONLY of carried context and quotes becomes empty after free-tier stripping and sends NOTHING.
    const onlyCarried = `${t("carry.ctx.head", { title: "Private Doc" })}\n${"b".repeat(45_000)}\n\n> Quoted secret line\n${t("carry.noteLine", { note: "Only quote" })}`;
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: {
          session_id: "s-buddy",
          messages: [
            userRow("u-only", onlyCarried, 3),
            botRow("a-only", `${t("carry.ctx.head", { title: "Echo" })}\n${"c".repeat(45_000)}`, 4),
          ],
          running: false,
          model: "gemini-2.5-flash",
          provider: "gemini",
          reasoning: "",
        },
        now: NOW,
      });
    });
    ownKeyChat.mockClear();
    onOpenFresh.mockClear();
    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "gemini")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={onOpenFresh}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    expect(ownKeyChat).not.toHaveBeenCalled();
    expect(onOpenFresh).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="long-chat-status"]')?.textContent).toBeTruthy();
  });

  it("handles cancellation while awaiting newThread, moves focus to toggle before disabling/removing buttons, and speaks honest Connected Stop copy in all 5 locales", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    openLongOwnKeyChat("buddy");

    // 1. Thread #3: cancellation while openFreshChatWithSummary awaits newThread cleans up thread and leaks no carry/note/ui.thread!
    let resolveNew!: (id: string | null) => void;
    const newThreadSpy = vi.spyOn(store.actions, "newThread").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNew = resolve;
        }),
    );
    const removeThreadSpy = vi.spyOn(store.actions, "removeThread").mockResolvedValue(undefined);
    let stopped = false;
    const beforeThread = store.getState().ui.thread;
    const openP = openFreshChatWithSummary("buddy", "Original chat", "Summary text", "t-orig", {
      gen: draftGen(),
      shop: shopOf(),
      isCancelled: () => stopped,
    });
    stopped = true;
    resolveNew("fresh-cancelled");
    expect(await openP).toBeNull();
    expect(newThreadSpy).toHaveBeenCalledWith("buddy", true);
    expect(removeThreadSpy).toHaveBeenCalledWith("buddy", "fresh-cancelled");
    expect(getCarried("fold:buddy:fresh-cancelled")).toHaveLength(0);
    expect(store.getState().chats["fold:buddy:fresh-cancelled"]?.items ?? []).toHaveLength(0);
    expect(store.getState().ui.thread).toBe(beforeThread);

    // 2. Thread #4: focus moves to long-chat-toggle BEFORE disabling Make shorter, removing Stop, and removing Dismiss!
    setAiChoice({ runtime: "own", provider: "openai" });
    const hangingHost: Partial<OwnKeyHost> = {
      ownKeyChat: vi.fn(async () => 42) as OwnKeyHost["ownKeyChat"],
      ownKeyStop: vi.fn(async () => {}),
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
          onOpenFreshWithSummary={vi.fn()}
          ownKeyHost={() => hangingHost as OwnKeyHost}
        />,
      ),
    );
    const toggleBtn = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!;
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => toggleBtn.click());
    }
    const shortenBtn = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!;
    shortenBtn.focus();
    expect(document.activeElement).toBe(shortenBtn);
    await act(async () => {
      shortenBtn.click();
      await flushMicrotasks();
    });
    expect(shortenBtn.disabled).toBe(true);
    expect(document.activeElement).toBe(toggleBtn);

    const stopBtn = host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten-stop"]')!;
    stopBtn.focus();
    expect(document.activeElement).toBe(stopBtn);
    await act(async () => {
      stopBtn.click();
      await flushMicrotasks();
    });
    expect(host.querySelector('[data-testid="long-chat-shorten-stop"]')).toBeNull();
    expect(document.activeElement).toBe(toggleBtn);

    const dismissBtn = host.querySelector<HTMLButtonElement>(".lc-dismiss")!;
    dismissBtn.focus();
    expect(document.activeElement).toBe(dismissBtn);
    act(() => dismissBtn.click());
    expect(host.querySelector('[data-testid="long-chat-status"]')).toBeNull();
    expect(document.activeElement).toBe(toggleBtn);

    // 3. Thread #6: honest Connected Stop notice across all 5 locales (zero Thai particles, zero em-dashes).
    for (const lang of ["en", "th", "ja", "ko", "zh"] as const) {
      setLang(lang);
      const stoppedConnected = t("chat.long.shortenStoppedConnected");
      expect(stoppedConnected.trim().length, lang).toBeGreaterThan(0);
      expect(stoppedConnected, lang).not.toContain("\u2014");
      if (lang === "th") {
        expect(stoppedConnected).not.toMatch(/(ค่ะ|คะ|ครับ)/);
        expect(t("chat.long.shortenTipConnected")).not.toMatch(/(ค่ะ|คะ|ครับ)/);
        expect(t("chat.long.shortenNoteConnected")).not.toMatch(/(ค่ะ|คะ|ครับ)/);
      }
    }
  });

  it("P: discloses truncation before paid Make shorter press and with the result, and says nothing about truncation when the whole chat fits", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    setAiChoice({ runtime: "own", provider: "openai" });

    // 1. Fitting chat (~45 KB total -> >25% fullness so pill shows, well under 60 KB shorten budget):
    // MUST NOT show any truncation disclosure before pressing Make shorter OR in the resulting fresh chat.
    const fitChunk = "a".repeat(22_000);
    act(() => {
      store.dispatch({ type: "bots", bots: [makeBot("buddy", "openai")] });
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: {
          session_id: "s-buddy",
          messages: [userRow("u-fit", fitChunk, 1), botRow("a-fit", fitChunk, 2)],
          running: false,
          model: "gpt-4.1",
          provider: "openai",
          reasoning: "",
        },
        now: NOW,
      });
    });
    const newThreadSpy = vi.spyOn(store.actions, "newThread").mockResolvedValueOnce("fresh-fit").mockResolvedValueOnce("fresh-trunc");
    const okHost: Partial<OwnKeyHost> = {
      ownKeyChat: vi.fn(async (_p, _s, _m, onEvent: (ev: KeyEvent) => void) => {
        onEvent({ event: "delta", text: "Concise summary" });
        onEvent({ event: "done" });
        return 1;
      }) as OwnKeyHost["ownKeyChat"],
      ownKeyStop: vi.fn(async () => {}),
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
          ownKeyHost={() => okHost as OwnKeyHost}
        />,
      ),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    expect(host.querySelector('[data-testid="long-chat-shorten-truncated"]')).toBeNull();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    const fitNote = store.getState().chats["fold:buddy:fresh-fit"]?.items.find((i) => i.kind === "system");
    expect(fitNote?.kind === "system" ? fitNote.text : "").toBe(t("chat.long.summaryReady"));
    const fitChip = getCarried("fold:buddy:fresh-fit")[0];
    expect(fitChip?.kind === "thread" ? fitChip.text : "").not.toMatch(/recent|older|left out|truncated/i);

    // 2. Truncated chat (>75 KB total -> exceeds 60 KB own-key shorten budget so older turns are omitted):
    // MUST clearly disclose truncation BEFORE pressing Make shorter AND again with the result!
    const bigChunk = "b".repeat(25_000);
    act(() => {
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: {
          session_id: "s-buddy",
          messages: [
            userRow("u-big-1", bigChunk, 1),
            botRow("a-big-1", bigChunk, 2),
            userRow("u-big-2", bigChunk, 3),
            botRow("a-big-2", bigChunk, 4),
          ],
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
          ownKeyHost={() => okHost as OwnKeyHost}
        />,
      ),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    const truncBefore = host.querySelector('[data-testid="long-chat-shorten-truncated"]');
    expect(truncBefore).not.toBeNull();
    expect(truncBefore!.textContent?.trim().length).toBeGreaterThan(0);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    expect(newThreadSpy).toHaveBeenCalledTimes(2);
    const truncNote = store.getState().chats["fold:buddy:fresh-trunc"]?.items.find((i) => i.kind === "system");
    expect(truncNote?.kind === "system" ? truncNote.text : "").not.toBe(t("chat.long.summaryReady"));
    expect(truncNote?.kind === "system" ? truncNote.text : "").toMatch(/recent|older|left out/i);
    const truncChip = getCarried("fold:buddy:fresh-trunc")[0];
    expect(truncChip?.kind === "thread" ? truncChip.text : "").toMatch(/recent|older|left out/i);
  });

  it("Q: free-tier Gemini strips carried context carried in Thai even after the app language is switched to English (both ordinary send and Make shorter)", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    setAiChoice({ runtime: "own", provider: "gemini" });

    // Author carried context + quote while app language is Thai.
    setLang("th");
    const thaiCtx = `${t("carry.ctx.head", { title: "แชตเงินเดือนลับ" })}\nข้อมูลเงินเดือนไตรมาส 4\n${t("carry.ctx.end", { title: "แชตเงินเดือนลับ" })}`;
    const thaiQuote = `> ข้อความอ้างอิงลับ\n${t("carry.noteLine", { note: "บันทึกภายใน" })}`;

    // Switch app language to English before sending / shortening!
    setLang("en");
    const pad = "a".repeat(25_000);
    const combined = `${thaiCtx}\n\n${thaiQuote}\n\nSummarize public items ${pad}`;

    // 1. Ordinary free-tier send path (`stripMessageForFreeTier`, used by `ownKey.ts`) MUST strip Thai carried context & quote!
    const strippedOrdinary = stripMessageForFreeTier(combined);
    expect(strippedOrdinary).toContain("Summarize public items");
    expect(strippedOrdinary).not.toContain("แชตเงินเดือนลับ");
    expect(strippedOrdinary).not.toContain("ข้อมูลเงินเดือนไตรมาส 4");
    expect(strippedOrdinary).not.toContain("ข้อความอ้างอิงลับ");
    expect(strippedOrdinary).not.toContain("บันทึกภายใน");

    // 2. Make shorter on free Gemini while app language is English MUST also strip Thai carried context & quote!
    act(() => {
      store.dispatch({ type: "bots", bots: [makeBot("buddy", "gemini")] });
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: {
          session_id: "s-buddy",
          messages: [userRow("u-th", combined, 1), botRow("a-th", `Public notes ${pad}`, 2)],
          running: false,
          model: "gemini-2.5-flash",
          provider: "gemini",
          reasoning: "",
        },
        now: NOW,
      });
    });
    const sentPrompts: string[] = [];
    const ownKeyChat = vi.fn(async (_p: string, _s: string, msgs: readonly { text: string }[], onEvent: (ev: KeyEvent) => void) => {
      sentPrompts.push(msgs.map((m) => m.text).join("\n"));
      onEvent({ event: "delta", text: "Public summary" });
      onEvent({ event: "done" });
      return 1;
    });
    const fakeHost: Partial<OwnKeyHost> = {
      ownKeyChat,
      ownKeyStop: vi.fn(async () => {}),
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
    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "gemini")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={vi.fn(async () => "fresh-th")}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    expect(ownKeyChat).toHaveBeenCalledTimes(1);
    expect(sentPrompts[0]).toContain("Summarize public items");
    expect(sentPrompts[0]).not.toContain("แชตเงินเดือนลับ");
    expect(sentPrompts[0]).not.toContain("ข้อมูลเงินเดือนไตรมาส 4");
    expect(sentPrompts[0]).not.toContain("ข้อความอ้างอิงลับ");
    expect(sentPrompts[0]).not.toContain("บันทึกภายใน");

    // 3. Keep inline all-language carry templates strictly in sync with all 5 locale dictionaries,
    // verify truncation copy in all 5 locales, and verify LongChatBar uses polite role="status" (never role="alert").
    for (const lang of LANGS) {
      expect(ALL_CTX_HEAD_TEMPLATES, lang).toContain(DICT[lang]["carry.ctx.head"]);
      expect(ALL_NOTE_LINE_PREFIXES, lang).toContain(DICT[lang]["carry.noteLine"].replace("{note}", ""));
      setLang(lang);
      for (const key of ["chat.long.shortenTruncatedBefore", "chat.long.summaryReadyTruncated", "chat.long.summaryTruncatedNote"] as const) {
        const text = t(key);
        expect(text.trim().length, `${lang}:${key}`).toBeGreaterThan(0);
        expect(text, `${lang}:${key}`).not.toContain("\u2014");
        if (lang === "th") expect(text, key).not.toMatch(/(ค่ะ|คะ|ครับ)/);
      }
    }
    setLang("en");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('.lc-live[role="status"][aria-live="polite"]')).not.toBeNull();
  });

  it("masks line-1 YAML secrets in both user and assistant messages before prepending speaker labels", () => {
    const keyName = ["pass", "word"].join("");
    const userSecret = ["User", "Yaml", "998877"].join("-");
    const botSecret = ["Bot", "Yaml", "112233"].join("-");
    const items: ChatItem[] = [
      { id: "u-sec", kind: "user", text: `${keyName}: ${userSecret}\nplease keep this private`, ts: S + 1 },
      { id: "a-sec", kind: "assistant", text: `${keyName}: ${botSecret}\nnoted`, ts: S + 2 },
    ];
    for (const mode of ["own_key", "connected"] as const) {
      const built = buildShortenInput(items, { mode });
      expect(built, mode).not.toBeNull();
      expect(built!.prompt, mode).not.toContain(userSecret);
      expect(built!.prompt, mode).not.toContain(botSecret);
      expect(built!.prompt, mode).toContain("••••");
    }
  });

  it("Connected Make shorter rejects timed-out or refused summary answers instead of opening a fresh summary chat", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("http");
    setDraftShop("shop-a");
    store.dispatch({ type: "shops", list: [{ id: "shop-a", name: "Shop A", owner: "K", role: "owner" }], current: "shop-a", left: [] });
    const bot = makeBot("buddy", "connected");
    const origKey = "fold:buddy:t-stop-reason";
    const row600 = {
      thread: "t-stop-reason",
      title: "Original chat",
      cwd: "",
      started_at: S,
      last: S + 10,
      running: false,
      needs: false,
      message_count: 600,
      kind: "chat" as const,
    };
    act(() => {
      store.dispatch({ type: "bots", bots: [bot] });
      store.dispatch({ type: "threads", bot: "buddy", threads: [row600] });
      store.dispatch({
        type: "chat.opened",
        bot: origKey,
        res: {
          session_id: "t-stop-reason",
          messages: [userRow("u-1", "Discuss launch plan", 1), botRow("a-1", "Plan ready", 2)],
          running: false,
          model: "",
          provider: "",
          reasoning: "",
        },
        now: NOW,
      });
    });

    const bridgeListeners = new Set<(ev: BridgeEvent) => void>();
    vi.spyOn(store.actions, "onBridgeEvent").mockImplementation((fn) => {
      bridgeListeners.add(fn);
      return () => bridgeListeners.delete(fn);
    });
    let scratchSeq = 0;
    vi.spyOn(store.actions, "newThread").mockImplementation(async () => `scratch-sr-${++scratchSeq}`);
    vi.spyOn(store.actions, "removeThread").mockResolvedValue();

    const outcomes: Array<{ text: string; stopReason: string }> = [
      { text: answerText({ text: "", stopReason: "stream_timeout" }), stopReason: "stream_timeout" },
      { text: answerText({ text: "", stopReason: "refusal" }), stopReason: "refusal" },
      { text: "Clean launch summary.", stopReason: "end_turn" },
    ];
    let callIdx = 0;
    vi.spyOn(store.actions, "threadSend").mockImplementation(async (_bot, thread) => {
      const next = outcomes[callIdx++];
      const ev: BridgeEvent = {
        event: "message",
        bot: "buddy",
        session: thread,
        id: `m-sr-${callIdx}`,
        text: next.text,
        stopReason: next.stopReason,
      };
      for (const fn of bridgeListeners) fn(ev);
      return null;
    });

    const onOpenFresh = vi.fn(async () => "fresh-sr");
    act(() =>
      root.render(
        <LongChatBar
          chatKey={origKey}
          bot={bot}
          thread="t-stop-reason"
          threadRow={row600}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={onOpenFresh}
        />,
      ),
    );

    // 1. Timed-out Connected summary emits nonempty answerText notice + stopReason: "stream_timeout" -> MUST reject!
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    expect(onOpenFresh).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="long-chat-status"]')?.textContent).toContain(t("chat.long.shortenFailed"));

    // 2. Refused Connected summary emits nonempty answerText notice + stopReason: "refusal" -> MUST reject!
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    expect(onOpenFresh).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="long-chat-status"]')?.textContent).toContain(t("chat.long.shortenFailed"));

    // 3. Normal stopReason: "end_turn" still succeeds and opens a fresh summary chat.
    if (!host.querySelector('[data-testid="long-chat-menu"]')) {
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    }
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click();
      await flushMicrotasks();
    });
    expect(onOpenFresh).toHaveBeenCalledTimes(1);
    expect(onOpenFresh).toHaveBeenCalledWith("Clean launch summary.", false);
  });

  it("aborts own-key Make shorter without calling ownKeyChat if sign-out occurs while ownKeyConnections is pending", async () => {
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
          messages: [userRow("u1", chunk, 1), botRow("a1", chunk, 2)],
          running: false,
          model: "gemini-2.5-flash",
          provider: "gemini",
          reasoning: "",
        },
        now: NOW,
      });
    });

    let resolveConns!: (rows: Array<{
      id: string;
      provider: string;
      label: string;
      freeTier: boolean;
      keyTier: "paid";
      addedAt: string;
      limit: { mode: "follow_key" };
      tryout: null;
      kept: boolean;
    }>) => void;
    const ownKeyConnections = vi.fn(
      () =>
        new Promise<Array<{
          id: string;
          provider: string;
          label: string;
          freeTier: boolean;
          keyTier: "paid";
          addedAt: string;
          limit: { mode: "follow_key" };
          tryout: null;
          kept: boolean;
        }>>((resolve) => {
          resolveConns = resolve;
        }),
    );
    const ownKeyChat = vi.fn(async (_p: string, _s: string, _m: readonly { text: string }[], onEvent: (ev: KeyEvent) => void) => {
      onEvent({ event: "delta", text: "Should never send" });
      onEvent({ event: "done" });
      return 1;
    });
    const fakeHost: Partial<OwnKeyHost> = {
      ownKeyChat,
      ownKeyStop: vi.fn(async () => {}),
      ownKeyConnections,
    };

    act(() =>
      root.render(
        <LongChatBar
          chatKey="buddy"
          bot={makeBot("buddy", "gemini")}
          running={false}
          offline={false}
          helped={false}
          onStartClean={vi.fn()}
          onOpenFreshWithSummary={vi.fn(async () => "fresh-signout")}
          ownKeyHost={() => fakeHost as OwnKeyHost}
        />,
      ),
    );

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-toggle"]')!.click());
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="long-chat-shorten"]')!.click());
    await flushMicrotasks();
    expect(ownKeyConnections).toHaveBeenCalledTimes(1);

    // Sign-out occurs while LongChatBar stays mounted behind Settings and ownKeyConnections is still pending.
    raiseDraftGen();
    await act(async () => {
      resolveConns([
        {
          id: "gemini",
          provider: "gemini",
          label: "Gemini",
          freeTier: false,
          keyTier: "paid",
          addedAt: "2026-12-01",
          limit: { mode: "follow_key" },
          tryout: null,
          kept: true,
        },
      ]);
      await flushMicrotasks();
    });

    expect(ownKeyChat).not.toHaveBeenCalled();
  });
});
