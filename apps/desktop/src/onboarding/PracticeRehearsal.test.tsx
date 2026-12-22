// Offline sample customer reply rehearsal (UX G02, #1111): verifies that a user without an account, network,
// key or provider can edit, shorten, review, revise, simulate approval, cancel, reset and exit an isolated
// sample using in-memory approval-core, while real drafts, history and localStorage stay untouched.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { getDraft, setDraft, clearDrafts } from "../app/drafts";
import { LANGS, setLang, t } from "../i18n";
import { withoutTags } from "../withoutTags";
import {
  createPracticeRehearsal,
  REHEARSAL_DRAFT_LIMIT,
  shortenRehearsalDraft,
  type RehearsalSnapshot,
} from "./practiceModel";
import { PracticeRehearsalView } from "./PracticeRehearsal";

const textOf = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const noop = () => {};

afterEach(() => {
  setLang("en");
  clearDrafts();
  vi.unstubAllGlobals();
});

describe("practice rehearsal engine (UX G02 #1111)", () => {
  it("starts offline with a fictional delivery question, visible recipient, editable initial draft and Practice status with zero network or storage calls", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("network must never be called");
    });
    const setItem = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("localStorage", { getItem: () => null, setItem, removeItem: vi.fn() });

    // Pre-existing real user draft must stay completely untouched throughout the rehearsal.
    setDraft("nam", "Real unsent message");

    const engine = await createPracticeRehearsal();
    const s = engine.snapshot();
    expect(s.phase).toBe("edit");
    expect(s.revision).toBe(1);
    expect(s.draft.length).toBeGreaterThan(20);
    expect(s.recipient).toContain("Mali");
    expect(s.customerMessage.toLowerCase()).toContain("delivery");
    expect(s.error).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(getDraft("nam")).toBe("Real unsent message");
  });

  it("supports editing, deterministic offline shortening, reviewing, revising back, and settling approval once via approval-core", async () => {
    const engine = await createPracticeRehearsal();
    const initial = engine.snapshot().draft;

    // Shorten makes the draft shorter without any provider call.
    engine.shorten();
    const shortened = engine.snapshot().draft;
    expect(shortened.length).toBeLessThan(initial.length);
    expect(shortened.trim().length).toBeGreaterThan(0);

    // Edit further, move to review (revises approval-core to revision 2), then revise back to edit.
    const edited = "Hi Mali, your sample kit arrives Thursday afternoon before Friday.";
    engine.setDraft(edited);
    const rev = await engine.review();
    expect(rev.ok).toBe(true);
    expect(engine.snapshot()).toMatchObject({ phase: "review", revision: 2, draft: edited });

    engine.revise();
    expect(engine.snapshot()).toMatchObject({ phase: "edit", draft: edited });

    // Edit again and review -> revision 3, then simulate confirmation.
    const finalWords = "Hi Mali, your sample kit is on schedule for Thursday afternoon.";
    engine.setDraft(finalWords);
    await engine.review();
    expect(engine.snapshot()).toMatchObject({ phase: "review", revision: 3 });

    const approved = await engine.approve();
    expect(approved.ok).toBe(true);
    expect(engine.snapshot()).toMatchObject({
      phase: "approved",
      settledWords: finalWords,
      error: null,
    });

    // A second approval attempt on the same request is refused by approval-core (settle-once invariant).
    const second = await engine.approve();
    expect(second.ok).toBe(false);
    expect(engine.snapshot().error).toBe("already_settled");
  });

  it("recovers from empty draft and limit+1 errors, supports cancel and reset with a fresh approval request id", async () => {
    const engine = await createPracticeRehearsal();
    const firstId = engine.snapshot().requestId;

    // Empty draft cannot be reviewed and reports a recoverable error in edit phase.
    engine.setDraft("   ");
    const emptyRes = await engine.review();
    expect(emptyRes.ok).toBe(false);
    expect(engine.snapshot()).toMatchObject({ phase: "edit", error: "empty" });

    // Limit + 1 is refused cleanly and recovers once trimmed back inside REHEARSAL_DRAFT_LIMIT.
    engine.setDraft("a".repeat(REHEARSAL_DRAFT_LIMIT + 1));
    expect(engine.snapshot().error).toBe("too_long");
    const overRes = await engine.review();
    expect(overRes.ok).toBe(false);
    expect(engine.snapshot()).toMatchObject({ phase: "edit", error: "too_long" });

    engine.setDraft("a".repeat(REHEARSAL_DRAFT_LIMIT));
    expect(engine.snapshot().error).toBeNull();
    expect((await engine.review()).ok).toBe(true);

    // Cancel settles decline in approval-core and moves to cancelled state.
    const cancelled = await engine.cancel();
    expect(cancelled.ok).toBe(true);
    expect(engine.snapshot().phase).toBe("cancelled");

    // Reset opens a fresh request id in approval-core and restores the initial sample draft.
    await engine.reset();
    const afterReset = engine.snapshot();
    expect(afterReset.phase).toBe("edit");
    expect(afterReset.requestId).not.toBe(firstId);
    expect(afterReset.revision).toBe(1);
    expect(afterReset.error).toBeNull();
    expect(afterReset.settledWords).toBeNull();
  });

  it("shortens custom multi-sentence drafts cleanly while keeping non-empty content", () => {
    const custom = "First sentence is concise and clear. Second sentence adds extra detail that can be trimmed away for brevity.";
    const short = shortenRehearsalDraft(custom, "default long", "default short");
    expect(short).toBe("First sentence is concise and clear.");
    expect(shortenRehearsalDraft("default long", "default long", "default short")).toBe("default short");
  });
});

describe("PracticeRehearsalView (UX G02 #1111)", () => {
  const base = (over: Partial<RehearsalSnapshot> = {}): RehearsalSnapshot => ({
    phase: "edit",
    requestId: "practice-reply-1",
    revision: 1,
    recipient: t("onb.practice.recipient"),
    channel: t("onb.practice.channel"),
    customerMessage: t("onb.practice.customerMsg"),
    draft: t("onb.practice.initialDraft"),
    settledWords: null,
    error: null,
    notice: "",
    busy: false,
    ...over,
  });

  it("keeps the Practice label and recipient visible through edit, review, approved and cancelled states and never claims delivery", () => {
    for (const phase of ["edit", "review", "approved", "cancelled"] as const) {
      const snap = base({
        phase,
        settledWords: phase === "approved" || phase === "cancelled" ? "Hi Mali, arrives Thursday." : null,
      });
      const html = renderToString(
        <PracticeRehearsalView
          state={snap}
          onDraft={noop}
          onShorten={noop}
          onReview={noop}
          onRevise={noop}
          onApprove={noop}
          onCancel={noop}
          onReset={noop}
          onExit={noop}
          onContinueSetup={noop}
        />,
      );
      const words = textOf(html);
      expect(html, phase).toContain('data-testid="practice-badge"');
      expect(words, phase).toContain(t("onb.practice.badge"));
      expect(html, phase).toContain('data-testid="practice-recipient"');
      expect(words, phase).toContain("Mali");
      expect(words, phase).not.toMatch(/sent the reply|delivered/i);
      if (phase === "approved") {
        expect(words).toContain("Nothing was sent");
        expect(html).toContain('data-testid="practice-outcome"');
      }
      if (phase === "cancelled") {
        expect(words).toContain("Nothing was sent");
        expect(html).toContain('data-testid="practice-outcome"');
      }
    }
  });

  it("renders all practice rehearsal labels in en, ja, ko and zh with no em-dashes", () => {
    const emDash = "\u2014";
    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(
        <PracticeRehearsalView
          state={base({ phase: "approved", settledWords: t("onb.practice.shortDraft") })}
          onDraft={noop}
          onShorten={noop}
          onReview={noop}
          onRevise={noop}
          onApprove={noop}
          onCancel={noop}
          onReset={noop}
          onExit={noop}
          onContinueSetup={noop}
        />,
      );
      const words = textOf(html);
      expect(words, lang).toContain(t("onb.practice.title"));
      expect(words, lang).toContain(t("onb.practice.badge"));
      expect(words, lang).toContain(t("onb.practice.approvedBanner"));
      expect(words, lang).not.toContain(emDash);
      if (lang !== "en") {
        expect(t("onb.practice.title", undefined, lang), lang).not.toBe(t("onb.practice.title", undefined, "en"));
        expect(t("onb.practice.approvedBanner", undefined, lang), lang).not.toBe(t("onb.practice.approvedBanner", undefined, "en"));
      }
    }
  });
});
