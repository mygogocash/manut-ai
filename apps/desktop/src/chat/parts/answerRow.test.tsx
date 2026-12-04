// The answer and the sent message in the flow's look (item 324): the row under an answer (Copy and Regenerate as words, the
// cost under the last one), the answer as an article named by its member, the 32px face, and a message that did not send
// with "Didn't send" and Try again. In all four languages.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { Bubble } from "./Bubble";
import { COPIED_MS, CopyButton } from "./Copy";
import { ANSWER_FACE } from "./faceSize";

const answer = { kind: "assistant" as const, text: "Offer a 10% discount." };
const draw = (props: Partial<Parameters<typeof Bubble>[0]> = {}) => renderToStaticMarkup(<Bubble item={answer} bot="buddy" {...props} />);
const failed = { kind: "user" as const, text: "Post the sale", error: "Buddy takes at most 60 messages an hour." };

afterEach(() => setLang("en"));

describe("the answer's row", () => {
  it("is a group named Answer actions, with Copy and Regenerate as words", () => {
    const out = draw({ onRegenerate: () => {} });
    expect(out).toMatch(/<div class="msg-acts" role="group" aria-label="Answer actions" data-testid="answer-acts">/);
    expect(out).toContain('<span class="copy-w">Copy</span>');
    expect(out).toMatch(/class="msg-act msg-regen"[^>]*data-testid="bubble-regenerate"/);
    expect(out).toContain("<span>Regenerate</span>");
  });

  it("puts Copy before Regenerate", () => {
    const out = draw({ onRegenerate: () => {} });
    expect(out.indexOf('data-testid="copy-answer"')).toBeLessThan(out.indexOf('data-testid="bubble-regenerate"'));
  });

  it("stays shown under the chat's last answer, with the cost the runtime did not report", () => {
    const out = draw({ last: true, cost: true, onRegenerate: () => {} });
    expect(out).toContain('class="msg-acts last"');
    expect(out).toContain('<span class="msg-cost" data-testid="answer-cost">cost not reported</span>');
  });

  it("says no cost under a last answer no turn made (an opening greeting), and stays shown", () => {
    const out = draw({ last: true });
    expect(out).toContain('class="msg-acts last"');
    expect(out).not.toContain("answer-cost");
  });

  it("has no cost under an earlier answer, whose row shows on hover", () => {
    const out = draw({ onRegenerate: () => {} });
    expect(out).not.toContain("answer-cost");
    expect(out).toContain('class="msg-acts"');
  });

  it("is never drawn on the answer still being written", () => {
    expect(draw({ streaming: true, last: true, cost: true, onRegenerate: () => {} })).not.toContain("answer-acts");
  });

  it("is drawn with Copy alone where the chat gives no Regenerate", () => {
    const out = draw();
    expect(out).toContain('data-testid="answer-acts"');
    expect(out).toContain('data-testid="copy-answer"');
    expect(out).not.toContain("bubble-regenerate");
  });
});

describe("an answer", () => {
  it("is an article named by the member who said it", () => {
    expect(draw({ who: "Buddy" })).toMatch(/<div class="msg a face" role="article" aria-label="Buddy" data-testid="bubble-bot">/);
  });

  it("is a plain block where no member is named (a SESSIONS agent's answer)", () => {
    expect(draw()).not.toContain('role="article"');
  });

  it("has the 32px face", () => {
    expect(ANSWER_FACE).toBe(32);
    expect(draw()).toMatch(/class="[^"]*msg-face[^"]*"[^>]*width:32px|width:32px[^>]*class="[^"]*msg-face/);
  });
});

describe("a message that did not send", () => {
  it("says Didn't send and why, under the words it keeps", () => {
    const out = renderToStaticMarkup(<Bubble item={failed} />);
    expect(out).toContain("Post the sale");
    expect(out).toContain('data-testid="bubble-error"');
    expect(out).toContain("Didn&#x27;t send · Buddy takes at most 60 messages an hour.");
  });

  it("offers Try again only where the chat can put the words back in the box", () => {
    expect(renderToStaticMarkup(<Bubble item={failed} />)).not.toContain("bubble-retry");
    const out = renderToStaticMarkup(<Bubble item={failed} onRetry={() => {}} />);
    expect(out).toMatch(/<button type="button" class="msg-retry" title="Put your message back in the box to send it again" data-testid="bubble-retry">Try again<\/button>/);
  });

  it("has no error line once sent", () => {
    expect(renderToStaticMarkup(<Bubble item={{ kind: "user", text: "hi" }} onRetry={() => {}} />)).not.toContain("bubble-error");
  });
});

describe("the copy control", () => {
  it("draws its word beside the icon when asked, and is named by it either way", () => {
    const worded = renderToStaticMarkup(<CopyButton text={() => "x"} words testId="c" />);
    expect(worded).toContain('aria-label="Copy"');
    expect(worded).toContain('<span class="copy-w">Copy</span>');
    const icon = renderToStaticMarkup(<CopyButton text={() => "x"} testId="c" />);
    expect(icon).toContain('aria-label="Copy"');
    expect(icon).not.toContain("copy-w");
  });

  it("says Copied for the flow's 2 seconds", () => {
    expect(COPIED_MS).toBe(2_000);
  });
});

describe("in ja, ko and zh", () => {
  it("the row, the cost and the failed send speak each language", () => {
    const words = {
      ja: ["回答の操作", "費用は報告されていません", "送信できませんでした", "もう一度"],
      ko: ["답변 작업", "비용이 보고되지 않음", "보내지 못했어요", "다시 시도"],
      zh: ["回答操作", "未报告费用", "未发送", "重试"],
    } as const;
    for (const [lang, [acts, cost, didnt, again]] of Object.entries(words) as [keyof typeof words, readonly string[]][]) {
      setLang(lang);
      const out = draw({ last: true, cost: true, onRegenerate: () => {} });
      expect(out, lang).toContain(`aria-label="${acts}"`);
      expect(out, lang).toContain(`>${cost}<`);
      const sent = renderToStaticMarkup(<Bubble item={failed} onRetry={() => {}} />);
      expect(sent, lang).toContain(didnt);
      expect(sent, lang).toContain(`>${again}<`);
    }
  });
});
