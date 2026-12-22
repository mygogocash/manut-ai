// Render and localization tests for IssueToDraftBarView (UX E11, #1162).
import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { LANGS, setLang, t } from "../i18n";
import { EMPTY_GATE_STATE, evaluateDraftGate, type DraftGateInput, type LaneGateState } from "./draftReviewGate";
import { IssueToDraftBarView } from "./IssueToDraftBar";

const HEAD_A = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const HEAD_B = "9876543210fedcba9876543210fedcba98765432";

function makeInput(over: Partial<DraftGateInput> = {}): DraftGateInput {
  return {
    worktree: "/home/you/.manut/lanes/oven-web/issue-42",
    repo: "you/oven-web",
    base: "main",
    branch: "kit/oven-web-issue-42",
    source: "github",
    issue: { number: 42, title: "Fix preheat timer drift", repo: "you/oven-web" },
    canSubmit: true,
    folder: { head: HEAD_A, clean: true },
    unsaved: 0,
    savedAt: null,
    tests: {
      running: [],
      stale: false,
      last: {
        tone: "ok",
        say: { key: "lane.tag.checkedN", vars: { n: 4 } },
        command: "pnpm test src/timer.test.ts",
        names: [],
        more: 0,
        at: 1_700_000_000_000,
      },
    },
    repairLedger: { verdict: "retry_passed", pendingRerun: null, records: [] },
    attribution: {
      replyId: "r1",
      revision: HEAD_A,
      shortRevision: HEAD_A.slice(0, 7),
      files: [{ path: "src/timer.ts", kind: "update", added: 6, removed: 2, lines: [] }],
      gaps: [],
    },
    pull: null,
    merged: false,
    remote: null,
    reviewStepAt: "closed",
    reviewBusy: false,
    draftTitle: "Fix preheat timer drift (#42)",
    draftBody: "Closes #42\n\nAdjusts preheat clock interval.",
    gate: EMPTY_GATE_STATE,
    ...over,
  };
}

afterEach(() => setLang("en"));

describe("IssueToDraftBarView (UX E11, #1162)", () => {
  it("renders source issue, repo, base, branch, head, attributed diff, and separated Local/CI/Review tags with draft preview", () => {
    const ev = evaluateDraftGate(makeInput());
    const html = renderToString(
      <IssueToDraftBarView evaluation={ev} gate={EMPTY_GATE_STATE} onPrepareDraft={() => {}} initialPreviewOpen />,
    );
    expect(html).toContain('data-testid="issue-to-draft-bar"');
    expect(html).toContain('data-ready="true"');
    expect(html).toContain("#42 · Fix preheat timer drift");
    expect(html).toContain("you/oven-web");
    expect(html).toContain("main");
    expect(html).toContain("kit/oven-web-issue-42");
    expect(html).toContain(HEAD_A.slice(0, 7));
    expect(html).toContain('data-testid="draft-gate-local"');
    expect(html).toContain('data-status="retry_passed"');
    expect(html).toContain('data-testid="draft-gate-ci"');
    expect(html).toContain('data-status="unknown"');
    expect(html).toContain(t("draftGate.ci.unknown"));
    expect(html).toContain('data-testid="draft-gate-review"');
    expect(html).toContain('data-status="not_prepared"');
    expect(html).toContain('data-testid="draft-gate-preview"');
    expect(html).toContain("src/timer.ts");
    expect(html).toContain(t("draftGate.noAutoNote"));
  });

  it("disables draft prep and renders invalidation alert when another session edited or reverted the lane", () => {
    const gate: LaneGateState = {
      ...EMPTY_GATE_STATE,
      preservedDraft: { title: "Fix #42", body: "Kept notes", savedAt: 10 },
      invalidated: { reason: "external_revert", previousHead: HEAD_A, currentHead: HEAD_B, at: 20 },
    };
    const ev = evaluateDraftGate(makeInput({ folder: { head: HEAD_B, clean: true }, gate }));
    const html = renderToString(<IssueToDraftBarView evaluation={ev} gate={gate} onPrepareDraft={() => {}} />);
    expect(html).toContain('data-ready="false"');
    expect(html).toContain('data-testid="draft-gate-invalidated"');
    expect(html).toContain('data-testid="draft-gate-blockers"');
    expect(html).toContain('data-blocker="invalidated"');
    expect(html).toMatch(/data-testid="draft-gate-prepare"[^>]*disabled=""|disabled=""[^>]*data-testid="draft-gate-prepare"/);
  });

  it("replaces draft prep with provider lookup button when the last response was lost", () => {
    const gate: LaneGateState = {
      ...EMPTY_GATE_STATE,
      preservedDraft: { title: "Fix #42", body: "Kept notes", savedAt: 10 },
      lookupRequired: { branch: "kit/oven-web-issue-42", head: HEAD_A, repo: "you/oven-web", reason: "timeout", at: 30 },
    };
    const ev = evaluateDraftGate(makeInput({ gate }));
    const html = renderToString(
      <IssueToDraftBarView evaluation={ev} gate={gate} onPrepareDraft={() => {}} onLookupProvider={() => {}} />,
    );
    expect(html).toContain('data-testid="draft-gate-lookup-banner"');
    expect(html).toContain('data-testid="draft-gate-lookup"');
    expect(html).not.toContain('data-testid="draft-gate-prepare"');
  });

  it("renders cleanly across all four supported locales (en, ja, ko, zh)", () => {
    const ev = evaluateDraftGate(makeInput());
    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(<IssueToDraftBarView evaluation={ev} gate={EMPTY_GATE_STATE} onPrepareDraft={() => {}} />);
      expect(html, lang).toContain(t("draftGate.title"));
      expect(html, lang).toContain(t("draftGate.ci.unknown"));
      expect(html, lang).toContain(t("draftGate.gateReady"));
    }
  });
});
