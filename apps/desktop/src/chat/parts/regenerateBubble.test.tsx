// Regenerate on an answer's bubble (item 302): drawn only when it is given, Stop in its place while one runs, and its words in all
// four languages.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { Bubble } from "./Bubble";

const answer = { kind: "assistant" as const, text: "Offer a 10% discount." };
const draw = (props: Partial<Parameters<typeof Bubble>[0]> = {}) => renderToStaticMarkup(<Bubble item={answer} bot="buddy" {...props} />);

afterEach(() => setLang("en"));

describe("Regenerate on an answer", () => {
  it("is drawn beside Copy when the chat gives it, and not otherwise", () => {
    expect(draw()).not.toContain("bubble-regenerate");
    const out = draw({ onRegenerate: () => {} });
    expect(out).toContain('data-testid="bubble-regenerate"');
    expect(out).toContain(">Regenerate<");
    expect(out).toContain('data-testid="copy-answer"');
  });

  it("is Stop while the new answer is written", () => {
    const out = draw({ onRegenerate: () => {}, onStop: () => {} });
    expect(out).toContain('data-testid="bubble-stop"');
    expect(out).toContain(">Stop<");
    expect(out).not.toContain("bubble-regenerate");
  });

  it("is never drawn on the answer still being written", () => {
    expect(draw({ onRegenerate: () => {}, streaming: true })).not.toContain("bubble-regenerate");
  });

  it("is never drawn on a message the person sent", () => {
    expect(renderToStaticMarkup(<Bubble item={{ kind: "user", text: "hi" }} onRegenerate={() => {}} />)).not.toContain("bubble-regenerate");
  });

  it("speaks ja, ko and zh", () => {
    for (const [lang, word] of [["ja", "再生成"], ["ko", "다시 생성"], ["zh", "重新生成"]] as const) {
      setLang(lang);
      expect(draw({ onRegenerate: () => {} }), lang).toContain(`>${word}<`);
    }
  });
});

describe("the flip between a regenerated answer and the one before it (item 324b)", () => {
  const flip = (n: number, m: number) => ({ n, m, onPrev: () => {}, onNext: () => {} });

  it("is drawn only where an answer replaced another, with the place and both arrows", () => {
    expect(draw()).not.toContain("answer-flip");
    expect(draw({ flip: flip(1, 1) })).not.toContain("answer-flip");
    const out = draw({ flip: flip(2, 2) });
    expect(out).toContain('data-testid="answer-flip"');
    expect(out).toContain("2 / 2");
    expect(out).toContain('aria-label="Answer 2 of 2"');
  });

  it("stops at either end: the first answer has no earlier one, the newest no later one", () => {
    const first = draw({ flip: flip(1, 2) });
    expect(/<button[^>]*data-testid="answer-flip-prev"[^>]*>/.exec(first)![0]).toContain("disabled");
    expect(/<button[^>]*data-testid="answer-flip-next"[^>]*>/.exec(first)![0]).not.toContain("disabled");
    const last = draw({ flip: flip(2, 2) });
    expect(/<button[^>]*data-testid="answer-flip-next"[^>]*>/.exec(last)![0]).toContain("disabled");
  });

  it("stays on a version of only media lines, which has no words to copy and no Regenerate of its own", () => {
    const out = renderToStaticMarkup(<Bubble item={{ kind: "assistant", text: "MEDIA:/tmp/a.png" }} bot="buddy" flip={flip(1, 2)} />);
    expect(out).toContain('data-testid="answer-flip-next"');
    expect(out).not.toContain("copy-answer");
    expect(renderToStaticMarkup(<Bubble item={{ kind: "assistant", text: "MEDIA:/tmp/a.png" }} bot="buddy" />)).not.toContain("answer-acts");
  });

  it("speaks ja, ko and zh", () => {
    for (const [lang, word] of [["ja", "回答 2 / 2"], ["ko", "답변 2 / 2"], ["zh", "第 2 个回答，共 2 个"]] as const) {
      setLang(lang);
      expect(draw({ flip: flip(2, 2) }), lang).toContain(`aria-label="${word}"`);
    }
  });
});
