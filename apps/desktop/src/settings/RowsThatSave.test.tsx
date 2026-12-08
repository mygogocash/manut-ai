// @vitest-environment jsdom
// Which rows save (item 326): the flow says every change in Settings saves at once with a small "Saved", so a control that changes a
// setting stands in a row that has the place for it. The pages are drawn on the server and read as a document, so this reads what a
// screen reader reads: the row of each control and whether that row has its live "Saved" place. A control moved into a plain `Row` by a
// later change loses its "Saved" without any other test noticing, and this one fails.
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { forgetIndex } from "./search/find";
import Settings from "./Settings.slot";
import { HowAnswersView } from "./HowAnswersPage";
import { SoundsRowsView } from "./SoundsRows";
import { VoiceView } from "./VoicePage";
import { DEFAULT_ANSWER_STYLE } from "../runtime/answerStyle";
import { DEFAULT_PREFS } from "../voice/voice";

const page = (html: string): ParentNode => new DOMParser().parseFromString(html, "text/html").body;
/** The "Saved" place of the row a control stands in: null when the control stands in no row, false when the row has no place for it. */
const saves = (host: ParentNode, testId: string): boolean | null => {
  const control = host.querySelector(`[data-testid="${testId}"]`);
  const row = control?.closest(".st-row");
  return row ? row.querySelector('[data-testid="row-save"]') !== null : null;
};

beforeEach(() => {
  setLang("en");
  vi.stubGlobal("localStorage", { getItem: () => null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetIndex();
});

describe("the rows that change a setting each have a place for Saved", () => {
  it("on General: language, notifications, quiet hours, disk, sounds, the box, suggestions, the inbox, titles and the window", () => {
    const host = page(renderToString(<Settings page="general" onClose={() => {}} />));
    const controls = [
      "language",
      "notify-seg",
      "notify-errors-seg",
      "set-hide-details",
      "set-quiet",
      "set-disk-warn",
      "sounds-seg",
      "set-after-send",
      "set-follow-up",
      "set-suggest",
      "set-working",
      "set-quiet-days",
      "set-settle-merged",
      "set-tasks-bar",
      "window-close-seg",
      "set-titles-on",
      "set-titles-model",
      "set-titles-effort",
    ];
    // every one of these is drawn on the page whatever the machine is (the rows that belong to a platform, such as keeping the Mac awake,
    // are left out of the list), so a control that has left its row or the page is named here and does not pass by being absent
    for (const id of controls) expect(saves(host, id), id).toBe(true);
  });

  it("on Sounds: each of the four rows, the one with Preview too", () => {
    const host = page(
      renderToString(
        <SoundsRowsView finish tone="default" settle effort onFinish={() => {}} onTone={() => {}} onSettle={() => {}} onEffort={() => {}} onPreview={() => {}} />,
      ),
    );
    for (const id of ["sound-finish-seg", "sound-tone", "sound-settle-seg", "sound-effort-seg"]) expect(saves(host, id), id).toBe(true);
    expect(saves(host, "sound-preview")).toBe(true);
  });

  it("on Voice: the language, where speech becomes text and the voice that reads answers; the facts below them are not settings", () => {
    const host = page(renderToString(<VoiceView offered prefs={DEFAULT_PREFS} statuses={{}} voices={[]} onLang={() => {}} onWhere={() => {}} onVoice={() => {}} />));
    for (const id of ["voice-lang", "voice-where", "voice-voice"]) expect(saves(host, id), id).toBe(true);
    for (const row of host.querySelectorAll('[data-testid="voice-works"] .st-row')) expect(row.querySelector('[data-testid="row-save"]'), row.textContent ?? "").toBeNull();
  });

  it("on How Manut answers: tone, length and instructions each stand in a SavedRow", () => {
    const host = page(
      renderToString(
        <HowAnswersView style={DEFAULT_ANSWER_STYLE} editable offline={false} loadError={null} onTone={() => {}} onLength={() => {}} onInstructions={() => {}} />,
      ),
    );
    for (const id of ["ans-tone", "ans-length", "ans-instructions"]) expect(saves(host, id), id).toBe(true);
  });

  it("draws every place empty, so nothing says Saved until a change is made", () => {
    const host = page(renderToString(<Settings page="general" onClose={() => {}} />));
    const marks = [...host.querySelectorAll('[data-testid="row-save"]')];
    expect(marks.length).toBeGreaterThan(0);
    for (const mark of marks) {
      expect(mark.getAttribute("role")).toBe("status");
      expect(mark.getAttribute("data-phase")).toBe("idle");
      expect(mark.textContent).toBe("");
    }
  });
});
