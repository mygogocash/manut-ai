// @vitest-environment jsdom
// UI and accessibility tests for ReviewNotesBatch (UX E04, #1118):
// - Unsent batch preview (notes, target, scope, local-only assurance, remove individual, cancel, send once)
// - Stale/moved anchor confirmation UI (never auto-jumps, keeps unresolved until human confirms or resolves)
// - Keyboard focus return on note removal and send error recovery
// - Supported locales (en, ja, ko, zh)
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import { noteChip } from "../chat/box/carry";
import { ReviewNotesBatch, ReviewNotesBatchView } from "./ReviewNotesBatch";
import { buildBatchPreview, getReviewNotes, recordReviewNote, resetReviewNotes, type ReviewNote } from "./reviewNotes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCOPE = { shop: "shop-a", account: "claude:one" };

const makeNote = (over: Partial<ReviewNote> = {}): ReviewNote => ({
  id: "n1",
  chatKey: "agent:lane-1",
  kind: "code",
  quote: "+const total = price * qty;",
  more: 0,
  note: "Handle zero quantity",
  scope: SCOPE,
  at: { file: "src/checkout.ts", range: { from: 10, to: 10, side: "new" } },
  anchorRev: "rev-1",
  currentRev: "rev-1",
  anchorStatus: "valid",
  sent: false,
  resolved: false,
  createdAt: 1,
  ...over,
});

describe("ReviewNotesBatchView (UX E04, #1118)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    setLang("en");
  });

  it("shows unsent batch target, revision, local-only notice, remove, cancel and single send", async () => {
    const notes = [
      makeNote({ id: "n1", note: "First check" }),
      makeNote({
        id: "n2",
        kind: "visual",
        at: undefined,
        visualAnchor: { tag: "button", component: "CheckoutButton", selector: "#pay", text: "Pay now" },
        note: "Increase contrast",
      }),
    ];
    const preview = buildBatchPreview(notes, "agent:lane-1", "checkout-lane", SCOPE, "rev-1");
    const onRemove = vi.fn();
    const onCancel = vi.fn();
    const onSend = vi.fn();

    await act(async () => {
      root.render(
        <ReviewNotesBatchView
          preview={preview}
          onRemove={onRemove}
          onCancel={onCancel}
          onSend={onSend}
          onConfirmMoved={vi.fn()}
          onResolve={vi.fn()}
        />,
      );
    });

    expect(host.textContent).toContain("checkout-lane");
    expect(host.textContent).toContain("rev-1");
    expect(host.textContent).toContain("never posts a public PR comment");
    expect(host.querySelectorAll('[data-testid="review-note-item"]')).toHaveLength(2);

    // Focus first remove button and click -> focus moves cleanly to second remove button before unmounting.
    const removes = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="review-note-remove"]')];
    removes[0]!.focus();
    await act(async () => {
      removes[0]!.click();
    });
    expect(onRemove).toHaveBeenCalledWith("n1");
    expect(document.activeElement).toBe(removes[1]);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="review-batch-cancel"]')!.click();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="review-batch-send"]')!.click();
    });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("shows moved and missing anchors as unresolved and requires explicit confirmation", async () => {
    const moved = makeNote({
      id: "m1",
      sent: true,
      anchorStatus: "moved",
      currentRev: "rev-2",
      suggestedAt: { file: "src/checkout.ts", range: { from: 16, to: 16, side: "new" } },
    });
    const missing = makeNote({
      id: "m2",
      sent: true,
      anchorStatus: "missing",
      currentRev: "rev-2",
      at: { file: "src/deleted.ts", range: { from: 4, to: 4, side: "new" } },
    });
    const preview = buildBatchPreview([moved, missing], "agent:lane-1", "checkout-lane", SCOPE, "rev-2");
    const onConfirmMoved = vi.fn();
    const onResolve = vi.fn();

    await act(async () => {
      root.render(
        <ReviewNotesBatchView
          preview={preview}
          onRemove={vi.fn()}
          onCancel={vi.fn()}
          onSend={vi.fn()}
          onConfirmMoved={onConfirmMoved}
          onResolve={onResolve}
        />,
      );
    });

    expect(host.querySelector('[data-testid="review-note-confirm"]')).not.toBeNull();
    expect(host.textContent).toContain("L10");
    expect(host.textContent).toContain("L16");
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="review-note-confirm"]')!.click();
    });
    expect(onConfirmMoved).toHaveBeenCalledWith("m1");

    const resolveButtons = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="review-note-resolve"]')];
    expect(resolveButtons.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      resolveButtons[resolveButtons.length - 1]!.click();
    });
    expect(onResolve).toHaveBeenCalledWith("m2");
  });

  it("shows send error recovery alert and scope refusal alert without dropping notes", async () => {
    const refused = makeNote({ id: "r1", scope: { shop: "other-shop" } });
    const preview = buildBatchPreview([refused], "agent:lane-1", "checkout-lane", SCOPE, "rev-1");

    await act(async () => {
      root.render(
        <ReviewNotesBatchView
          preview={preview}
          error="Could not send review notes. Try again."
          onRemove={vi.fn()}
          onCancel={vi.fn()}
          onSend={vi.fn()}
          onConfirmMoved={vi.fn()}
          onResolve={vi.fn()}
        />,
      );
    });

    expect(host.querySelector('[data-testid="review-batch-error"] [role="status"]')?.textContent).toBe(
      "Could not send review notes. Try again.",
    );
    expect(host.querySelector('[data-testid="review-batch-refused"]')).not.toBeNull();
    expect(host.querySelector<HTMLButtonElement>('[data-testid="review-batch-send"]')?.disabled).toBe(true);
  });

  it("renders translated copy across en, ja, ko and zh", () => {
    const preview = buildBatchPreview([makeNote()], "agent:lane-1", "checkout-lane", SCOPE, "rev-1");
    for (const lang of LANGS) {
      setLang(lang);
      const html = renderToString(
        <ReviewNotesBatchView
          preview={preview}
          onRemove={vi.fn()}
          onCancel={vi.fn()}
          onSend={vi.fn()}
          onConfirmMoved={vi.fn()}
          onResolve={vi.fn()}
        />,
      );
      expect(html, lang).toContain(DICT[lang]["diff.notes.title"]);
      expect(html, lang).toContain(DICT[lang]["diff.notes.cancel"]);
      expect(html, lang).not.toContain("{n}");
      expect(html, lang).not.toContain("{target}");
    }
  });

  it("fails closed when the target coding session is missing without dropping unsent notes", async () => {
    resetReviewNotes();
    const chatKey = "agent:missing-lane";
    const chip = noteChip("+const x = 1;", "Check x", SCOPE, "mc-1", { file: "src/x.ts", range: { from: 1, to: 1, side: "new" } }, { anchorRev: "rev-1" })!;
    recordReviewNote(chatKey, chip, { kind: "code", rev: "rev-1" });

    await act(async () => {
      root.render(<ReviewNotesBatch chatKey={chatKey} targetLabel="missing-lane" targetScope={SCOPE} currentRev="rev-1" />);
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="review-batch-send"]')!.click();
    });

    expect(host.querySelector('[data-testid="review-batch-error"]')).not.toBeNull();
    expect(getReviewNotes(chatKey)).toHaveLength(1);
    resetReviewNotes();
  });
});
