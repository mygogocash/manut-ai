// Behavioral tests for QueueMark and QueueExplain (UX E08, #1122):
// preserves one-click buttons (×, ↵, ↓), adds plain-language labels beside held rows distinguishing
// adding now (without stopping), stopping and sending next, waiting (already with agent), and
// explaining uncertain/unused delivery before manual resend across all four locales.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../../i18n";
import { QueueExplain, QueueMark, queueActionSummary } from "./QueueMark";

afterEach(() => setLang("en"));

describe("QueueMark and QueueExplain (#1122)", () => {
  it("preserves the three one-click buttons and distinguishes steer, stop-and-send, waiting, unknown, and unused in plain language", () => {
    const steerHtml = renderToStaticMarkup(createElement(QueueMark, { onPick: vi.fn() }));
    expect(steerHtml).toContain('data-testid="queue-acts"');
    expect(steerHtml).toContain('data-testid="queue-mark"');
    expect(steerHtml).toContain('data-choice="steer"');
    expect(steerHtml).toContain('data-testid="queue-edit"');
    expect(steerHtml).toContain('data-testid="queue-delete"');

    // Steer mode (add now without stopping)
    expect(queueActionSummary({})).toMatchObject({ mode: "steer" });
    const steerExplain = renderToStaticMarkup(createElement(QueueExplain, {}));
    expect(steerExplain).toContain('data-testid="queue-action-label"');
    expect(steerExplain).toContain('data-mode="steer"');
    expect(steerExplain).toContain(DICT.en["sq.labelSteer"]);

    // Stop-and-send mode (agent cannot steer)
    const noSteerOff = { steer: "DSH has no way to take a message mid-answer" };
    expect(queueActionSummary({ off: noSteerOff })).toMatchObject({ mode: "now" });
    const nowExplain = renderToStaticMarkup(createElement(QueueExplain, { off: noSteerOff }));
    expect(nowExplain).toContain('data-mode="now"');
    expect(nowExplain).toContain(DICT.en["sq.labelNow"]);

    // Already with agent (all actions disabled)
    const handedOff = {
      steer: "Already with Codex · it takes it next",
      now: "Already with Codex · it takes it next",
      edit: "Already with Codex · it takes it next",
      delete: "Already with Codex · it takes it next",
    };
    expect(queueActionSummary({ off: handedOff })).toMatchObject({ mode: "wait" });
    const waitExplain = renderToStaticMarkup(createElement(QueueExplain, { off: handedOff }));
    expect(waitExplain).toContain('data-mode="wait"');
    expect(waitExplain).toContain("Already with Codex");

    // Uncertain delivery before manual resend
    expect(queueActionSummary({ unknown: true, unused: false })).toMatchObject({ mode: "unknown" });
    const unknownExplain = renderToStaticMarkup(createElement(QueueExplain, { unknown: true, unused: false }));
    expect(unknownExplain).toContain('data-mode="unknown"');
    expect(unknownExplain).toContain(DICT.en["sq.unknownDetail"]);

    // Unused because the previous answer stopped first
    expect(queueActionSummary({ unknown: true, unused: true })).toMatchObject({ mode: "unused" });
    const unusedExplain = renderToStaticMarkup(createElement(QueueExplain, { unknown: true, unused: true }));
    expect(unusedExplain).toContain('data-mode="unused"');
    expect(unusedExplain).toContain(DICT.en["sq.unusedDetail"]);
  });

  it("localizes every plain-language follow-up label in all four languages with zero em-dashes", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const steerHtml = renderToStaticMarkup(createElement(QueueExplain, {}));
      const nowHtml = renderToStaticMarkup(createElement(QueueExplain, { off: { steer: "no steer" } }));
      const unknownHtml = renderToStaticMarkup(createElement(QueueExplain, { unknown: true }));
      const unusedHtml = renderToStaticMarkup(createElement(QueueExplain, { unknown: true, unused: true }));
      expect(steerHtml, lang).toContain(DICT[lang]["sq.labelSteer"]);
      expect(nowHtml, lang).toContain(DICT[lang]["sq.labelNow"]);
      expect(unknownHtml, lang).toContain(DICT[lang]["sq.unknownDetail"]);
      expect(unusedHtml, lang).toContain(DICT[lang]["sq.unusedDetail"]);
      for (const h of [steerHtml, nowHtml, unknownHtml, unusedHtml]) {
        expect(h, lang).not.toContain("\u2014");
        expect(h, lang).not.toMatch(/\{\w+\}/);
      }
    }
  });
});
