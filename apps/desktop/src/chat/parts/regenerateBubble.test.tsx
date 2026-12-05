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
