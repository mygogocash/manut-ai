// Model attribution and accessible disabled-flip reasons on Bubble (Bubble.tsx):
// - Shows only the clean model name under a finished assistant answer when known — never a key, account, secret, or price.
// - Resolves per-turn model attribution from the paired activity turn's model.call trace (never leaking another turn's model).
// - Gives disabled answer-version flip arrows accessible title + aria-describedby reasons.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { LANGS, setLang, t } from "../../i18n";
import type { ChatItem } from "../../state/store";
import { Bubble, resolveAnswerModel, safeModelName } from "./Bubble";

const FAKE_KEY = ["sk", "ant", "api03", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");
const FAKE_GHP = ["ghp", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_");

afterEach(() => setLang("en"));

describe("safeModelName", () => {
  it("accepts clean model names and strips provider/org slash prefixes", () => {
    expect(safeModelName("Opus 5.5")).toBe("Opus 5.5");
    expect(safeModelName("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(safeModelName("gpt-5.4")).toBe("gpt-5.4");
    expect(safeModelName("anthropic/claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
    expect(safeModelName("openrouter/anthropic/claude-opus-5-5")).toBe("claude-opus-5-5");
  });

  it("rejects API keys, secrets, accounts, emails, prices, placeholders, and control chars", () => {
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
      "OpenAI (your key)",
      "Your Claude Code account",
      "owner@example.com",
      "https://api.example.com/v1",
      "gpt-5.4 $0.03",
      "claude ฿5",
      "claude 100 satang",
      "Bearer secret-token",
      "model\ninjected",
      "Opus\u202E5.5",
      "x".repeat(90),
    ]) {
      expect(safeModelName(bad), bad).toBeNull();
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

  it("falls back to chatModel only for the last answered turn when no turn calls exist and not switched", () => {
    const plain: ChatItem[] = [
      { kind: "user", id: "u1", ts: 1, text: "Hi" },
      { kind: "assistant", id: "a1", ts: 2, text: "Hello" },
    ];
    expect(resolveAnswerModel({ messageId: "a1", items: plain, last: true, cost: true, chatModel: "gpt-5.4" })).toBe("gpt-5.4");
    // never misattributes a greeting (cost=false), an earlier answer (last=false), or a model switched for the next turn
    expect(resolveAnswerModel({ messageId: "a1", items: plain, last: true, cost: false, chatModel: "gpt-5.4" })).toBeNull();
    expect(resolveAnswerModel({ messageId: "a1", items: plain, last: false, cost: true, chatModel: "gpt-5.4" })).toBeNull();
    expect(resolveAnswerModel({ messageId: "a1", items: plain, last: true, cost: true, chatModel: "gpt-5.4", modelPicked: true })).toBeNull();
  });

  it("rejects unsafe model values even when passed via prop or turn call", () => {
    expect(resolveAnswerModel({ prop: `Opus 5.5 ${FAKE_KEY}` })).toBeNull();
    expect(resolveAnswerModel({ prop: "OpenAI (your key)" })).toBeNull();
  });
});

describe("Bubble model attribution and disabled flip reasons", () => {
  const answer = { kind: "assistant" as const, text: "Here is the summary." };

  it("shows only the clean model name under a finished assistant answer, never while streaming or on user messages", () => {
    const out = renderToStaticMarkup(<Bubble item={answer} bot="buddy" model="Opus 5.5" />);
    expect(out).toContain('data-testid="answer-model"');
    expect(out).toContain(">Opus 5.5<");
    expect(out).toContain('aria-label="Answered by Opus 5.5"');

    // hides while streaming and never shows on user bubbles or unsafe strings
    expect(renderToStaticMarkup(<Bubble item={answer} bot="buddy" model="Opus 5.5" streaming />)).not.toContain("answer-model");
    expect(renderToStaticMarkup(<Bubble item={{ kind: "user", text: "hi" }} model="Opus 5.5" />)).not.toContain("answer-model");
    expect(renderToStaticMarkup(<Bubble item={answer} bot="buddy" model={`Opus ${FAKE_KEY}`} />)).not.toContain("answer-model");
    expect(renderToStaticMarkup(<Bubble item={answer} bot="buddy" model="OpenAI (your key)" />)).not.toContain("answer-model");
  });

  it("speaks the model attribution label in all five languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const out = renderToStaticMarkup(<Bubble item={answer} bot="buddy" model="Opus 5.5" />);
      expect(out, lang).toContain(`aria-label="${t("bub.model", { model: "Opus 5.5" })}"`);
    }
  });

  it("gives disabled version-flip arrows accessible title and aria-describedby reasons", () => {
    const first = renderToStaticMarkup(<Bubble item={answer} bot="buddy" flip={{ n: 1, m: 2, onPrev: () => {}, onNext: () => {} }} />);
    const prevTag = /<button[^>]*data-testid="answer-flip-prev"[^>]*>/.exec(first)?.[0] ?? "";
    expect(prevTag).toContain("disabled");
    expect(prevTag).toContain('title="Already viewing the first answer."');
    expect(prevTag).toMatch(/aria-describedby="[^"]+"/);
    expect(first).toContain("Already viewing the first answer.");

    const last = renderToStaticMarkup(<Bubble item={answer} bot="buddy" flip={{ n: 2, m: 2, onPrev: () => {}, onNext: () => {} }} />);
    const nextTag = /<button[^>]*data-testid="answer-flip-next"[^>]*>/.exec(last)?.[0] ?? "";
    expect(nextTag).toContain("disabled");
    expect(nextTag).toContain('title="Already viewing the latest answer."');
    expect(nextTag).toMatch(/aria-describedby="[^"]+"/);
    expect(last).toContain("Already viewing the latest answer.");
  });
});
