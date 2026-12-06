// The lines a stopped or failed turn leaves in the thread, and the answer row that kept its words (item 324): drawn as the flow
// says, Try again only where it can be sent again as it stands, and all of it in four languages.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { Bubble } from "./Bubble";
import { TurnEndLine } from "./TurnEndLine";
import type { TurnEnd } from "./turnEnd";

afterEach(() => setLang("en"));

const stopped = (allowed = 0): TurnEnd => ({ kind: "stopped", allowed, kept: false });
const failed = (over: Partial<TurnEnd> = {}): TurnEnd => ({ kind: "failed", allowed: 0, kept: false, ...over });

describe("the line after a stopped turn", () => {
  it("is one quiet system line that says nothing was sent in a member's chat", () => {
    const out = renderToStaticMarkup(<TurnEndLine end={stopped()} member />);
    expect(out).toContain('class="line sys"');
    expect(out).toContain('data-testid="turn-stopped"');
    expect(out).toContain('data-allowed="0"');
    expect(out).toContain("You stopped this turn. Nothing was sent.");
  });

  it("says how many actions were approved and that they may already have gone out, and carries the count for the tests that read it", () => {
    const out = renderToStaticMarkup(<TurnEndLine end={stopped(2)} member />);
    expect(out).toContain('data-allowed="2"');
    expect(out).toContain("You approved 2 actions, and they may already have gone out");
    expect(out).not.toContain("had already gone out");
    expect(out).not.toContain("Nothing was sent");
  });

  it("never says nothing was sent in a coding chat, whose agent has modes that never ask", () => {
    const out = renderToStaticMarkup(<TurnEndLine end={stopped()} member={false} />);
    expect(out).toContain("You stopped this turn.");
    expect(out).not.toContain("Nothing was sent");
  });

  it("has no button: a stopped turn asked for nothing more", () => {
    expect(renderToStaticMarkup(<TurnEndLine end={stopped()} member onRetry={() => {}} />)).not.toContain("<button");
  });
});

describe("the line after a failed turn", () => {
  it("says why in red words, with Try again when the message can go again as it stands", () => {
    const out = renderToStaticMarkup(<TurnEndLine end={failed({ why: "Buddy takes at most 60 messages an hour." })} member onRetry={() => {}} />);
    expect(out).toContain('class="turn-failed"');
    expect(out).toContain('data-testid="turn-failed"');
    expect(out).toContain("No answer came: Buddy takes at most 60 messages an hour.");
    expect(out).toMatch(/<button[^>]*class="turn-retry"[^>]*data-testid="turn-retry"[^>]*>Try again<\/button>/);
  });

  it("has no Try again when it cannot be sent again, or when the answer row above has it", () => {
    expect(renderToStaticMarkup(<TurnEndLine end={failed()} member />)).not.toContain("turn-retry");
    expect(renderToStaticMarkup(<TurnEndLine end={failed({ kept: true })} member />)).toContain("This answer stopped halfway.");
  });

  it("escapes the runtime's words rather than reading them as markup", () => {
    const out = renderToStaticMarkup(<TurnEndLine end={failed({ why: "<img src=x onerror=alert(1)>" })} member />);
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img");
  });
});

describe("the lines in ja, ko and zh", () => {
  it("are words in each language, with Try again and the stop line both translated, and the stop line only a maybe about what went out", () => {
    // each language's "may already have gone out", as it reads in the line for one approval and for several
    for (const [lang, again, maybe] of [["ja", "もう一度", "可能性があります"], ["ko", "다시 시도", "수 있어요"], ["zh", "重试", "可能已经发出"]] as const) {
      setLang(lang);
      const stop = renderToStaticMarkup(<TurnEndLine end={stopped(3)} member />);
      expect(stop, lang).not.toContain("You stopped");
      expect(stop, lang).toContain("3");
      expect(stop, lang).toContain(maybe);
      expect(renderToStaticMarkup(<TurnEndLine end={stopped(1)} member />), lang).toContain(maybe);
      const fail = renderToStaticMarkup(<TurnEndLine end={failed({ why: "x" })} member onRetry={() => {}} />);
      expect(fail, lang).not.toContain("No answer came");
      expect(fail, lang).toContain(`>${again}</button>`);
    }
  });
});

describe("the answer that kept words from a stopped or failed turn", () => {
  const half = (partial: "stopped" | "failed") => ({ kind: "assistant" as const, text: "The first two steps are", partial });
  const draw = (partial: "stopped" | "failed" | undefined, props: Partial<Parameters<typeof Bubble>[0]> = {}) =>
    renderToStaticMarkup(<Bubble item={partial ? half(partial) : { kind: "assistant", text: "Done." }} bot="buddy" {...props} />);

  it("is marked Stopped when the person stopped it, so it is never taken for a whole answer", () => {
    const out = draw("stopped");
    expect(out).toContain('data-testid="answer-stopped"');
    expect(out).toContain(">Stopped<");
    expect(out).toContain('data-partial="stopped"');
  });

  it("is not marked Stopped when it failed: the red line after it says why", () => {
    const out = draw("failed");
    expect(out).not.toContain("answer-stopped");
    expect(out).toContain('data-partial="failed"');
  });

  it("is not marked at all while it is still being written, or when it is whole", () => {
    expect(draw("stopped", { streaming: true })).not.toContain("answer-stopped");
    const whole = draw(undefined);
    expect(whole).not.toContain("answer-stopped");
    expect(whole).not.toContain("data-partial");
  });

  it("offers Try again where a whole answer offers Regenerate, and the same send", () => {
    for (const p of ["stopped", "failed"] as const) {
      const out = draw(p, { onRegenerate: () => {} });
      expect(out, p).toMatch(/data-testid="bubble-regenerate"/);
      expect(out, p).toContain("<span>Try again</span>");
      expect(out, p).not.toContain("<span>Regenerate</span>");
    }
    expect(draw(undefined, { onRegenerate: () => {} })).toContain("<span>Regenerate</span>");
  });

  it("keeps Copy beside it, so the words that were written can be taken", () => {
    expect(draw("stopped")).toContain('data-testid="copy-answer"');
  });

  it("says Stopped in ja, ko and zh", () => {
    for (const [lang, word] of [["ja", "停止しました"], ["ko", "멈춤"], ["zh", "已停止"]] as const) {
      setLang(lang);
      expect(draw("stopped"), lang).toContain(`>${word}<`);
    }
  });
});
