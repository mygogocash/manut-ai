// @vitest-environment jsdom
// Model attribution and accessible disabled-flip reasons on Bubble (Bubble.tsx):
// - Shows only a strict ASCII safe model name under a finished assistant answer when known — never a key, account,
//   secret, endpoint, price, plan, or localized route label.
// - Resolves per-turn model attribution from the paired activity turn's model.call trace (walking past same-turn
//   non-watch assistant rows, failing closed on unsafe trailing calls, watch rows, flipped versions, agent/AgentBox
//   chats, and history-loaded chats) and reacts live to store updates via useSyncExternalStore while keeping Bubble memoized.
// - Uses ARIA 1.2 compliant visually-hidden (.k-vh) screen-reader text without aria-label on generic spans.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../../i18n";
import { getStore, type ChatItem } from "../../state/store";
import { Bubble, resolveAnswerModel, safeModelName } from "./Bubble";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAKE_KEY = ["sk", "ant", "api03", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");
const FAKE_GHP = ["ghp", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_");
const FAKE_STRIPE = ["sk", "live", "abcdef1234567890"].join("_");
const FAKE_PK = ["pk", "live", "abcdef1234567890"].join("_");

afterEach(() => setLang("en"));

describe("safeModelName", () => {
  it("accepts clean ASCII model names and strips known safe provider prefixes", () => {
    expect(safeModelName("Opus 5.5")).toBe("Opus 5.5");
    expect(safeModelName("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(safeModelName("gpt-5.4")).toBe("gpt-5.4");
    expect(safeModelName("Gemini 2.5 Pro")).toBe("Gemini 2.5 Pro");
    expect(safeModelName("Qwen3 32B")).toBe("Qwen3 32B");
    expect(safeModelName("anthropic/claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(safeModelName("openrouter/anthropic/claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(safeModelName("ollama/llama3.2:8b")).toBe("llama3.2:8b");
    expect(safeModelName("ollama/qwen2.5:1.5b")).toBe("qwen2.5:1.5b");
    expect(safeModelName("ollama/qwen2.5:0.5b")).toBe("qwen2.5:0.5b");
  });

  it("fails closed on keys, accounts, org/user IDs, domains, host:port, IPs, prices, plans, prose, and localized labels", () => {
    for (const bad of [
      "",
      "   ",
      "default",
      "auto",
      "unknown",
      "sample",
      "none",
      FAKE_KEY,
      `opus ${FAKE_GHP}`,
      FAKE_STRIPE,
      FAKE_PK,
      "acct_123456",
      "org-acme",
      "org_12345",
      "usr_98765",
      "cus_55555",
      "pat-abcdef",
      "key=abc123",
      "org-acme/gpt-5.4",
      "Practice sample",
      "OpenAI (your key)",
      "OpenAI (คีย์ของคุณ)",
      "วงเงินฟรีของ Manut AI",
      "Ollama (on this computer)",
      "Ollama (Ollama Cloud)",
      "Your Claude Code account",
      "owner@example.com",
      "https://api.example.com/v1",
      "api.internal.corp",
      "localhost:11434",
      "10.0.0.5:8080",
      "host:8080",
      "api.internal:8080/v1",
      "127.0.0.1",
      "gpt-5.4 $0.03",
      "0.03 EUR",
      "claude 0.03 EUR",
      "200 JPY",
      "gpt 200 JPY",
      "5 cents",
      "opus 5 cents",
      "0.02/M",
      "Pro plan",
      "claude ฿5",
      "claude 100 satang",
      "Bearer secret-token",
      "model\ninjected",
      "Opus\u202E5.5",
      "This is multi word prose",
      "x".repeat(65),
    ]) {
      expect(safeModelName(bad), bad).toBeNull();
    }
  });

  it("fails closed on localized runtime bai.* route labels in all five languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const label of [
        t("bai.sampleWho"),
        t("bai.who", { provider: "OpenAI" }),
        t("bai.hosted"),
        t("bai.local.whoLocal", { provider: "Ollama" }),
        t("bai.local.whoCloud", { provider: "Ollama" }),
      ]) {
        expect(safeModelName(label), `${lang}: ${label}`).toBeNull();
      }
    }
  });
});

describe("resolveAnswerModel", () => {
  const items: ChatItem[] = [
    { kind: "user", id: "u1", ts: 1, text: "First question" },
    {
      kind: "activity",
      id: "act1",
      ts: 2,
      turn: {
        id: "t1",
        startedAt: 2000,
        endedAt: 3000,
        status: "",
        steps: [],
        skills: [],
        streaming: "",
        calls: [{ id: "c1", model: "claude-haiku-5-5", input_tokens: 100, output_tokens: 20 }],
      },
    },
    { kind: "assistant", id: "a1", ts: 3, text: "First answer" },
    { kind: "user", id: "u2", ts: 4, text: "Second question" },
    {
      kind: "activity",
      id: "act2",
      ts: 5,
      turn: {
        id: "t2",
        startedAt: 5000,
        endedAt: 6000,
        status: "",
        steps: [],
        skills: [],
        streaming: "",
        calls: [
          { id: "c2", model: "claude-sonnet-5-5", input_tokens: 200, output_tokens: 40 },
          { id: "c3", model: "claude-opus-5-5", input_tokens: 300, output_tokens: 60 },
        ],
      },
    },
    { kind: "assistant", id: "a2", ts: 6, text: "Second answer" },
  ];

  it("resolves each answer's own model from its preceding turn's calls without cross-turn leakage", () => {
    expect(resolveAnswerModel({ messageId: "a1", items })).toBe("claude-haiku-5-5");
    expect(resolveAnswerModel({ messageId: "a2", items })).toBe("claude-opus-5-5");
  });

  it("walks past same-turn non-watch assistant notes (clarify-note-*) to find the turn's activity calls", () => {
    const multiMsg: ChatItem[] = [
      { kind: "user", id: "u1", ts: 1, text: "Run checks" },
      {
        kind: "activity",
        id: "act1",
        ts: 2,
        turn: {
          id: "t1",
          startedAt: 2000,
          endedAt: 3000,
          status: "",
          steps: [],
          skills: [],
          streaming: "",
          calls: [{ id: "c1", model: "claude-opus-5-5", input_tokens: 100, output_tokens: 20 }],
        },
      },
      { kind: "assistant", id: "clarify-note-1", ts: 3, text: "Using your answer…" },
      { kind: "assistant", id: "a1", ts: 4, text: "All checks passed." },
    ];
    expect(resolveAnswerModel({ messageId: "a1", items: multiMsg })).toBe("claude-opus-5-5");
  });

  it("returns null immediately for watch bubbles", () => {
    const withWatch: ChatItem[] = [
      ...items,
      { kind: "assistant", id: "w1", ts: 7, text: "Watch digest", watch: { name: "Morning brief", ts: 7 } },
    ];
    expect(resolveAnswerModel({ messageId: "w1", items: withWatch })).toBeNull();
    expect(resolveAnswerModel({ messageId: "a2", items, watch: true })).toBeNull();
    expect(resolveAnswerModel({ prop: "Opus 5.5", watch: true })).toBeNull();
  });

  it("fails closed when the latest recorded model call is unsafe instead of falling back to an earlier call", () => {
    const unsafeLatest: ChatItem[] = [
      { kind: "user", id: "u1", ts: 1, text: "Question" },
      {
        kind: "activity",
        id: "act1",
        ts: 2,
        turn: {
          id: "t1",
          startedAt: 2000,
          endedAt: 3000,
          status: "",
          steps: [],
          skills: [],
          streaming: "",
          calls: [
            { id: "c1", model: "claude-sonnet-5-5", input_tokens: 100, output_tokens: 20 },
            { id: "c2", model: "OpenAI (your key)", input_tokens: 200, output_tokens: 30 },
          ],
        },
      },
      { kind: "assistant", id: "a1", ts: 3, text: "Answer" },
    ];
    expect(
      resolveAnswerModel({ messageId: "a1", items: unsafeLatest, last: true, cost: true, chatModel: "gpt-5.4", hasLiveTurn: true }),
    ).toBeNull();
  });

  it("gates chatModel fallback strictly: live non-agent/non-AgentBox latest non-watch answer without post-turn switch", () => {
    const plain: ChatItem[] = [
      { kind: "user", id: "u1", ts: 1, text: "Hi" },
      { kind: "assistant", id: "a1", ts: 2, text: "Hello" },
    ];
    expect(
      resolveAnswerModel({ messageId: "a1", items: plain, last: true, cost: true, chatModel: "gpt-5.4", hasLiveTurn: true }),
    ).toBe("gpt-5.4");
    // Fail closed for history-loaded answers (no live turn in session)
    expect(resolveAnswerModel({ messageId: "a1", items: plain, last: true, cost: true, chatModel: "gpt-5.4" })).toBeNull();
    expect(
      resolveAnswerModel({ messageId: "a1", items: plain, last: true, cost: true, chatModel: "gpt-5.4", hasLiveTurn: false }),
    ).toBeNull();
    // Fail closed for greetings (cost=false), earlier answers (last=false), or post-turn switch (modelPicked=true)
    expect(
      resolveAnswerModel({ messageId: "a1", items: plain, last: true, cost: false, chatModel: "gpt-5.4", hasLiveTurn: true }),
    ).toBeNull();
    expect(
      resolveAnswerModel({ messageId: "a1", items: plain, last: false, cost: true, chatModel: "gpt-5.4", hasLiveTurn: true }),
    ).toBeNull();
    expect(
      resolveAnswerModel({ messageId: "a1", items: plain, last: true, cost: true, chatModel: "gpt-5.4", modelPicked: true, hasLiveTurn: true }),
    ).toBeNull();
    // Fail closed for agent:* sessions and AgentBox chats without per-turn model.call evidence
    expect(
      resolveAnswerModel({ bot: "agent:lane-1", messageId: "a1", items: plain, last: true, cost: true, chatModel: "gpt-5.4", hasLiveTurn: true }),
    ).toBeNull();
    expect(
      resolveAnswerModel({ bot: "buddy", messageId: "a1", items: plain, last: true, cost: true, chatModel: "gpt-5.4", hasLiveTurn: true, hasAgentBox: true }),
    ).toBeNull();
    // Fail closed when flipped to an older version (1 / 2) where a newer non-watch assistant item exists later in items
    const versions: ChatItem[] = [
      { kind: "user", id: "u1", ts: 1, text: "Hi" },
      { kind: "assistant", id: "a1", ts: 2, text: "First draft" },
      { kind: "user", id: "u2", ts: 3, text: "Hi" },
      { kind: "assistant", id: "a2", ts: 4, text: "Second draft" },
    ];
    expect(
      resolveAnswerModel({ messageId: "a1", items: versions, last: true, cost: true, chatModel: "gpt-5.4", hasLiveTurn: true }),
    ).toBeNull();
    expect(
      resolveAnswerModel({ messageId: "a2", items: versions, last: true, cost: true, chatModel: "gpt-5.4", hasLiveTurn: true }),
    ).toBe("gpt-5.4");
    // Fail closed when a newer turn's activity item already started after items[idx]
    const withNewerActivity: ChatItem[] = [
      { kind: "user", id: "u1", ts: 1, text: "Earlier" },
      { kind: "assistant", id: "a1", ts: 2, text: "Earlier answer" },
      { kind: "user", id: "u2", ts: 3, text: "Follow-up" },
      {
        kind: "activity",
        id: "act2",
        ts: 4,
        turn: { id: "t2", startedAt: 4000, status: "", steps: [], skills: [], streaming: "" },
      },
    ];
    expect(
      resolveAnswerModel({ messageId: "a1", items: withNewerActivity, last: true, cost: true, chatModel: "gpt-5.4", hasLiveTurn: true }),
    ).toBeNull();
  });

  it("rejects unsafe model values even when passed via prop or turn call", () => {
    expect(resolveAnswerModel({ prop: `Opus 5.5 ${FAKE_KEY}` })).toBeNull();
    expect(resolveAnswerModel({ prop: "OpenAI (your key)" })).toBeNull();
  });
});

describe("Bubble model attribution, ARIA 1.2 compliance, and disabled flip reasons", () => {
  const answer = { kind: "assistant" as const, text: "Here is the summary." };

  it("renders ARIA 1.2 compliant .k-vh screen-reader label without aria-label on the generic span", () => {
    const out = renderToStaticMarkup(<Bubble item={answer} bot="buddy" model="Opus 5.5" />);
    const tag = /<span[^>]*data-testid="answer-model"[^>]*>/.exec(out)?.[0] ?? "";
    expect(tag).toContain('data-testid="answer-model"');
    expect(tag).not.toContain("aria-label=");
    expect(out).toContain('<span class="k-vh">Answered by Opus 5.5</span><span aria-hidden="true">Opus 5.5</span>');

    // hides while streaming and never shows on user bubbles, watch bubbles, or unsafe strings
    expect(renderToStaticMarkup(<Bubble item={answer} bot="buddy" model="Opus 5.5" streaming />)).not.toContain("answer-model");
    expect(renderToStaticMarkup(<Bubble item={{ ...answer, watch: { name: "Watch", ts: 1 } }} bot="buddy" model="Opus 5.5" />)).not.toContain("answer-model");
    expect(renderToStaticMarkup(<Bubble item={{ kind: "user", text: "hi" }} model="Opus 5.5" />)).not.toContain("answer-model");
    expect(renderToStaticMarkup(<Bubble item={answer} bot="buddy" model={`Opus ${FAKE_KEY}`} />)).not.toContain("answer-model");
    expect(renderToStaticMarkup(<Bubble item={answer} bot="buddy" model="OpenAI (your key)" />)).not.toContain("answer-model");
  });

  it("speaks the model attribution label in all five languages via .k-vh", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const out = renderToStaticMarkup(<Bubble item={answer} bot="buddy" model="Opus 5.5" />);
      expect(out, lang).toContain(`<span class="k-vh">${t("bub.model", { model: "Opus 5.5" })}</span>`);
    }
  });

  it("gives disabled version-flip arrows accessible title, aria-describedby, and .k-vh reason text", () => {
    const first = renderToStaticMarkup(<Bubble item={answer} bot="buddy" flip={{ n: 1, m: 2, onPrev: () => {}, onNext: () => {} }} />);
    const prevTag = /<button[^>]*data-testid="answer-flip-prev"[^>]*>/.exec(first)?.[0] ?? "";
    expect(prevTag).toContain("disabled");
    expect(prevTag).toContain('title="Already viewing the first answer."');
    expect(prevTag).toMatch(/aria-describedby="[^"]+"/);
    expect(first).toContain('class="k-vh">Already viewing the first answer.');

    const last = renderToStaticMarkup(<Bubble item={answer} bot="buddy" flip={{ n: 2, m: 2, onPrev: () => {}, onNext: () => {} }} />);
    const nextTag = /<button[^>]*data-testid="answer-flip-next"[^>]*>/.exec(last)?.[0] ?? "";
    expect(nextTag).toContain("disabled");
    expect(nextTag).toContain('title="Already viewing the latest answer."');
    expect(nextTag).toMatch(/aria-describedby="[^"]+"/);
    expect(last).toContain('class="k-vh">Already viewing the latest answer.');
  });
});

describe("Bubble live store subscription for model attribution", () => {
  let host: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
  });

  it("renders late model.call updates and clears fallback on model.set without Bubble props changing", () => {
    const store = getStore();
    const laneBot = "agent:live-model-badge-test";
    const chatBot = "live-model-fallback-test";
    const now = Date.now();

    // 1. Late model.call arriving after the assistant message on a coding lane (Bubble props stay identical)
    store.dispatch({
      type: "chat.opened",
      bot: laneBot,
      now,
      res: { messages: [], model: "gpt-5.4", provider: "openai", reasoning: "", session_id: "s-lane", running: false },
    });
    store.dispatch({ type: "event", ev: { event: "turn.start", bot: laneBot, turn_id: "turn-live-1" }, now });
    store.dispatch({ type: "event", ev: { event: "message", bot: laneBot, id: "msg-live-1", text: "Done." }, now: now + 10 });

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const stableItem = { kind: "assistant" as const, id: "msg-live-1", text: "Done." };

    act(() => {
      root.render(<Bubble item={stableItem} bot={laneBot} last cost />);
    });
    // No model.call yet and agent:* never falls back to chat.model
    expect(host.querySelector('[data-testid="answer-model"]')).toBeNull();

    act(() => {
      store.dispatch({
        type: "event",
        ev: { event: "model.call", bot: laneBot, call_id: "c-live-1", model: "anthropic/claude-opus-5-5", input_tokens: 100, output_tokens: 20 },
        now: now + 20,
      });
    });
    const badge = host.querySelector('[data-testid="answer-model"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toContain("claude-opus-5-5");

    // 2. Non-agent chat fallback clears immediately when model.set records a post-turn model switch
    store.dispatch({
      type: "chat.opened",
      bot: chatBot,
      now,
      res: { messages: [], model: "gpt-5.4", provider: "openai", reasoning: "", session_id: "s-chat", running: false },
    });
    store.dispatch({ type: "event", ev: { event: "turn.start", bot: chatBot, turn_id: "turn-chat-1" }, now });
    store.dispatch({ type: "event", ev: { event: "message", bot: chatBot, id: "msg-chat-1", text: "Hi there." }, now: now + 10 });
    store.dispatch({ type: "event", ev: { event: "turn.end", bot: chatBot, outcome: "done" }, now: now + 20 });

    const chatItem = { kind: "assistant" as const, id: "msg-chat-1", text: "Hi there." };
    act(() => {
      root.render(<Bubble item={chatItem} bot={chatBot} last cost />);
    });
    expect(host.querySelector('[data-testid="answer-model"]')?.textContent).toContain("gpt-5.4");

    act(() => {
      store.dispatch({
        type: "model.set",
        bot: chatBot,
        current: { model: "claude-opus-5-5", provider: "anthropic", reasoning: "" },
        change: { model: "claude-opus-5-5" },
      });
    });
    expect(host.querySelector('[data-testid="answer-model"]')).toBeNull();
  });

  it("never leaks current chat.model onto a history-loaded answer when a follow-up turn starts, interrupts, or errors without replying", () => {
    const store = getStore();
    const now = Date.now();
    const histItem = { kind: "assistant" as const, id: "hist-a1", text: "Yesterday's reply." };

    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    for (const outcome of ["interrupted", "error"] as const) {
      const bot = `history-leak-${outcome}-test`;
      store.dispatch({
        type: "chat.opened",
        bot,
        now,
        res: {
          messages: [
            { id: "hist-u1", role: "user", text: "Yesterday", ts: now / 1000 - 3600 },
            { id: "hist-a1", role: "assistant", text: "Yesterday's reply.", ts: now / 1000 - 3500 },
          ],
          model: "gpt-5.4",
          provider: "openai",
          reasoning: "",
          session_id: `s-${outcome}`,
          running: false,
        },
      });

      act(() => {
        root.render(<Bubble item={histItem} bot={bot} last cost />);
      });
      // Reopened history with no live turn -> no badge
      expect(host.querySelector('[data-testid="answer-model"]')).toBeNull();

      // User starts a follow-up turn (active turn with activity appended after hist-a1) -> hist-a1 MUST stay unbadged
      act(() => {
        store.dispatch({ type: "event", ev: { event: "turn.start", bot, turn_id: `turn-follow-${outcome}` }, now: now + 10 });
      });
      expect(host.querySelector('[data-testid="answer-model"]')).toBeNull();

      // Follow-up turn stops or errors without an assistant reply -> hist-a1 MUST STILL stay unbadged
      act(() => {
        store.dispatch({ type: "event", ev: { event: "turn.end", bot, outcome }, now: now + 20 });
      });
      expect(host.querySelector('[data-testid="answer-model"]')).toBeNull();
    }

    // Reopened history while a turn is already running (running: true) -> hist-a1 MUST stay unbadged
    const runningBot = "history-leak-running-open-test";
    store.dispatch({
      type: "chat.opened",
      bot: runningBot,
      now,
      res: {
        messages: [
          { id: "hist-u1", role: "user", text: "Yesterday", ts: now / 1000 - 3600 },
          { id: "hist-a1", role: "assistant", text: "Yesterday's reply.", ts: now / 1000 - 3500 },
        ],
        model: "gpt-5.4",
        provider: "openai",
        reasoning: "",
        session_id: "s-running",
        running: true,
      },
    });
    act(() => {
      root.render(<Bubble item={histItem} bot={runningBot} last cost />);
    });
    expect(host.querySelector('[data-testid="answer-model"]')).toBeNull();
  });
});
