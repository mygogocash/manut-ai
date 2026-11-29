// The status capsule drawn (item 168), with react-dom/server as the other component tests are: the grid of fifteen dots and the word with
// its light, one status region that a screen reader hears once, the grid alone where there is no room for the word, the typing row that
// carries it, and the lane mark that carries only a working lane's.
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { TypingRow } from "../chat/parts/Typing";
import { LaneDot } from "../code/LaneDot";
import { laneMarkOf } from "../code/laneMark";
import { setLang, t } from "../i18n";
import { CAPSULE_STATES, capsuleWord } from "./capsule";
import { CapsuleGlyph, StatusCapsule } from "./StatusCapsule";

afterEach(() => setLang("en"));

const count = (html: string, needle: string | RegExp) => (typeof needle === "string" ? html.split(needle).length - 1 : (html.match(needle) ?? []).length);

describe("the capsule", () => {
  it("is a grid of fifteen empty dots, hidden from a screen reader, and one word that shimmers", () => {
    for (const state of CAPSULE_STATES) {
      const html = renderToString(<StatusCapsule state={state} />);
      expect(html, state).toContain(`data-s="${state}"`);
      expect(html, state).toContain(`data-state="${state}"`);
      expect(count(html, "<i></i>"), state).toBe(15);
      // the grid is decoration; the word is the content
      expect(html, state).toMatch(/<span class="capsule-g" data-s="\w+" aria-hidden="true">/);
      expect(html, state).toContain(`<span class="capsule-w mo-shimmer">${capsuleWord(state)}</span>`);
      // the word is said once: nowhere else in the markup
      expect(count(html, capsuleWord(state)), state).toBe(1);
    }
  });

  it("is one status region, so a screen reader hears the word when it appears and the new word alone when it changes, never a frame", () => {
    const html = renderToString(<StatusCapsule state="reading" lead="Kami is writing" />);
    expect(count(html, 'role="status"')).toBe(1);
    // only what changed is read out: the first showing says who, the next words say what
    expect(html).toContain('aria-atomic="false"');
    expect(html).toContain('<span class="vh">Kami is writing. </span>');
    // nothing in it changes with the dots or the light: no aria-label or live text that depends on a frame
    expect(html).not.toContain("aria-label");
    expect(html).not.toContain("aria-live");
  });

  it("has no lead unless it is given one, and says it before the word", () => {
    expect(renderToString(<StatusCapsule state="running" />)).not.toContain('class="vh"');
    const html = renderToString(<StatusCapsule state="running" lead="Kit is working" />);
    expect(html.indexOf("Kit is working")).toBeLessThan(html.indexOf(capsuleWord("running")));
  });

  it("is the same word and shape in every language, and says it in that language", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const html = renderToString(<StatusCapsule state="searching" />);
      expect(html, lang).toContain(`>${t("live.searching")}</span>`);
      expect(count(html, "<i></i>"), lang).toBe(15);
    }
  });

  it("stands alone as the grid where the line's own words say the state: no word, no status region", () => {
    const html = renderToString(<CapsuleGlyph state="writing" testId="g" />);
    expect(html).toContain('data-testid="g"');
    expect(html).toContain('aria-hidden="true"');
    expect(count(html, "<i></i>")).toBe(15);
    expect(html).not.toContain("role=");
    expect(html).not.toContain(capsuleWord("writing"));
  });
});

describe("the typing row", () => {
  it("carries the capsule where the three dots were, and no dots", () => {
    const html = renderToString(<TypingRow bot="kami" name="Kami" capsule="reading" />);
    expect(html).toContain('data-testid="typing-bubble"');
    expect(html).toContain('data-testid="typing-capsule"');
    expect(html).toContain('data-state="reading"');
    expect(html).not.toContain("ui-typing");
  });

  it("says Thinking until a step says otherwise", () => {
    const html = renderToString(<TypingRow bot="kami" name="Kami" />);
    expect(html).toContain('data-state="thinking"');
    expect(html).toContain(t("row.thinking"));
  });

  it("has one announcement in all: the capsule's, which names the member once, and no label on the row besides", () => {
    const html = renderToString(<TypingRow bot="kami" name="Kami" capsule="running" />);
    expect(count(html, 'role="status"')).toBe(1);
    expect(html).toContain("Kami is writing. ");
    expect(html).not.toContain("aria-label");
    expect(count(html, capsuleWord("running"))).toBe(1);
  });
});

describe("a lane's working mark", () => {
  it("is the grid for the step, in the dot's place, when the lane works and the step is one of the five", () => {
    const html = renderToString(<LaneDot mark={laneMarkOf("working", false, "running")} testId="m" />);
    expect(html).toContain('class="lane-dot run capsule-mark"');
    expect(html).toContain('data-capsule="running"');
    expect(html).toContain('data-tone="run"');
    expect(html).toContain('data-status="working"');
    expect(html).toContain('aria-hidden="true"');
    expect(count(html, "<i></i>")).toBe(15);
  });

  it("is the plain pulsing dot when the step is none of the five", () => {
    const html = renderToString(<LaneDot mark={laneMarkOf("working", false, null)} testId="m" />);
    expect(html).toContain('class="lane-dot run"');
    expect(html).not.toContain("capsule");
    expect(html).not.toContain("<i>");
  });

  it("is never the grid for Needs you or a failure, whatever state it is given: those stay the still dots", () => {
    for (const s of ["needs_you", "failed", "tests_failed", "reverted", "checked", "unconfirmed", "not_run"] as const) {
      const html = renderToString(<LaneDot mark={laneMarkOf(s, false, "running")} testId="m" />);
      expect(html, s).not.toContain("capsule");
      expect(html, s).not.toContain("<i>");
      expect(html, s).toContain(`data-status="${s}"`);
    }
  });
});
