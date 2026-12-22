// Render and localization tests for CompareHandoffView (UX E10, #1124).
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import { buildCompareHandoffPreview, type CompareOption } from "./compareOptions";
import { CompareHandoffView } from "./CompareHandoff";

const OPT_A: CompareOption = {
  letter: "A",
  laneId: "lane-0001-alpha",
  shortId: "-alpha",
  jobId: "job-1",
  agent: "Claude Code",
  model: "Opus 5.5",
  title: "Add PromptPay QR",
  branch: "kit/qr-a",
  state: "answered",
  answer: "Inline SVG QR implementation.",
  filesCount: 2,
  pendingApproval: false,
  accessRevoked: false,
  outputUnavailable: false,
  isHelper: false,
};

const OPT_B: CompareOption = {
  ...OPT_A,
  letter: "B",
  laneId: "lane-0002-beta",
  shortId: "2-beta",
  branch: "kit/qr-b",
};

afterEach(() => setLang("en"));

describe("CompareHandoffView (UX E10, #1124)", () => {
  it("renders option identity, included and omitted context lists, unsent note preview, and explicit lane actions", () => {
    const preview = buildCompareHandoffPreview({
      selected: OPT_A,
      allOptions: [OPT_A, OPT_B],
      helpers: [{ laneId: "h1", shortId: "h1", title: "Helper", isHelper: true }],
      existingDraft: "Keep my note",
    });
    const html = renderToString(
      <CompareHandoffView preview={preview} onOpenLane={() => {}} onStageDraft={() => {}} onClear={() => {}} />,
    );
    expect(html).toContain('data-testid="compare-handoff"');
    expect(html).toContain('data-option="A"');
    expect(html).toContain('data-testid="compare-handoff-included"');
    expect(html).toContain('data-testid="compare-handoff-omitted"');
    expect(html).toContain("kit/qr-a");
    expect(html).toContain("Option B");
    expect(html).toContain("Inline SVG QR implementation.");
    expect(html).toContain('data-testid="compare-handoff-open"');
    expect(html).toContain('data-testid="compare-handoff-stage"');
  });

  it("disables open and stage actions fail-closed when access is revoked", () => {
    const preview = buildCompareHandoffPreview({
      selected: { ...OPT_A, accessRevoked: true },
      allOptions: [OPT_A, OPT_B],
      helpers: [],
      existingDraft: "",
    });
    const html = renderToString(
      <CompareHandoffView preview={preview} onOpenLane={() => {}} onStageDraft={() => {}} onClear={() => {}} />,
    );
    expect(html).toContain('data-testid="compare-handoff-revoked"');
    expect(html).toMatch(/data-testid="compare-handoff-open"[^>]*disabled=""|disabled=""[^>]*data-testid="compare-handoff-open"/);
    expect(html).toMatch(/data-testid="compare-handoff-stage"[^>]*disabled=""|disabled=""[^>]*data-testid="compare-handoff-stage"/);
  });

  it("renders translated headings and notices in all four locales (en, ja, ko, zh)", () => {
    const preview = buildCompareHandoffPreview({
      selected: OPT_A,
      allOptions: [OPT_A, OPT_B],
      helpers: [],
      existingDraft: "",
    });
    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(<CompareHandoffView preview={preview} onOpenLane={() => {}} onClear={() => {}} />);
      expect(html, lang).toContain(t("side.compare.includedHeading"));
      expect(html, lang).toContain(t("side.compare.omittedHeading"));
      expect(html, lang).toContain(t("side.compare.openLane", { letter: "A" }));
    }
  });
});
