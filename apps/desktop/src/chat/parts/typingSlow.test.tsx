// The typing bubble of a model that says nothing for a while (item 324, the flow's "Loading"): nothing added before ten seconds, one
// sentence from ten, Stop and a faster model from a minute, in four languages. The first draw reads the stage from the clock, so
// renderToString shows each of them.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { TypingRow } from "./Typing";

afterEach(() => setLang("en"));

const count = (html: string, needle: string) => html.split(needle).length - 1;
const row = (silentMs: number | undefined, props: Partial<Parameters<typeof TypingRow>[0]> = {}) =>
  renderToString(<TypingRow bot="kami" name="Kami" since={silentMs === undefined ? undefined : Date.now() - silentMs} onStop={() => {}} onFaster={() => {}} {...props} />);

describe("the typing bubble of a slow model", () => {
  it("adds nothing in the first ten seconds, or when no silence is given", () => {
    for (const silent of [0, 4_000, 9_000, undefined]) {
      const html = row(silent);
      expect(html, String(silent)).not.toContain("typing-slow");
      expect(html, String(silent)).not.toContain("typing-ways");
      expect(html, String(silent)).not.toContain("slow right now");
    }
  });

  it("adds one sentence after ten seconds, for the eye, and says it in the capsule's own region so it is read once", () => {
    const html = row(12_000);
    expect(html).toContain('data-testid="typing-slow"');
    expect(html).toMatch(/class="ty-slow" aria-hidden="true"/);
    // once to see, once in the one status region: no second region, no label on the row
    expect(count(html, "The model is slow right now")).toBe(2);
    expect(count(html, 'role="status"')).toBe(1);
    expect(html).not.toContain("aria-label");
  });

  it("offers nothing to press between ten seconds and a minute: nothing blocks", () => {
    const html = row(50_000);
    expect(html).toContain("typing-slow");
    expect(html).not.toContain("typing-ways");
    expect(html).not.toContain("<button");
  });

  it("offers Stop and Try a faster model from a minute", () => {
    const html = row(61_000);
    expect(html).toContain('data-testid="typing-ways"');
    expect(html).toMatch(/<button[^>]*class="ty-way"[^>]*data-testid="typing-stop"[^>]*>Stop<\/button>/);
    expect(html).toMatch(/<button[^>]*class="ty-way"[^>]*data-testid="typing-faster"[^>]*>Try a faster model<\/button>/);
    expect(html.indexOf("typing-stop")).toBeLessThan(html.indexOf("typing-faster"));
  });

  it("offers only the ways it is given: no faster model where the box has no model menu, no Stop where the chat cannot stop", () => {
    const noMenu = row(61_000, { onFaster: undefined });
    expect(noMenu).toContain("typing-stop");
    expect(noMenu).not.toContain("typing-faster");
    const noStop = row(61_000, { onStop: undefined });
    expect(noStop).toContain("typing-faster");
    expect(noStop).not.toContain("typing-stop");
    expect(row(61_000, { onStop: undefined, onFaster: undefined })).not.toContain("typing-ways");
  });

  it("keeps the capsule as it was: the face, the status region and the bubble", () => {
    const html = row(61_000);
    expect(html).toContain('data-testid="typing-bubble"');
    expect(html).toContain('data-testid="typing-capsule"');
    expect(html).toContain("Kami is writing. ");
  });

  it("speaks ja, ko and zh, each with its sentence and its two ways out", () => {
    for (const [lang, slow, faster, stop] of [
      ["ja", "いまモデルの応答が遅くなっています", "もっと速いモデルを試す", "停止"],
      ["ko", "지금 모델이 느려요", "더 빠른 모델 써 보기", "멈추기"],
      ["zh", "模型目前响应较慢", "试试更快的模型", "停止"],
    ] as const) {
      setLang(lang);
      const html = row(61_000);
      expect(html, lang).toContain(slow);
      expect(html, lang).toContain(`>${faster}</button>`);
      expect(html, lang).toContain(`>${stop}</button>`);
    }
  });
});
