// Isolated offline sample customer reply rehearsal (UX G02, #1111).
// Uses an ephemeral in-memory `InMemoryApprovalStore` from `@manut/approval-core` so editing,
// shortening, reviewing, revising, approving, cancelling and resetting follow the same
// settle-once and revision-binding rules as production without touching any network, provider,
// connector, shell, store history or saved user draft.
import { InMemoryApprovalStore, type ApprovalOption } from "@manut/approval-core";
import { t } from "../i18n";

/** Maximum reply length measured in UTF-16 code units, matching the text area's native unit. */
export const REHEARSAL_DRAFT_LIMIT = 500;

/** Target character cap when shortening a custom user-written draft offline. */
const CUSTOM_SHORT_CAP = 120;

export type RehearsalPhase = "edit" | "review" | "approved" | "cancelled";
export type RehearsalError = "empty" | "too_long" | "already_settled" | "stale_revision" | null;

export interface RehearsalSnapshot {
  readonly phase: RehearsalPhase;
  readonly requestId: string;
  readonly revision: number;
  readonly recipient: string;
  readonly channel: string;
  readonly customerMessage: string;
  readonly draft: string;
  readonly settledWords: string | null;
  readonly error: RehearsalError;
  readonly notice: string;
  readonly busy: boolean;
}

export interface RehearsalActionResult {
  readonly ok: boolean;
  readonly error?: Exclude<RehearsalError, null>;
}

const OPTIONS: readonly ApprovalOption[] = [
  { id: "approve", label: "Approve", effect: "approve" },
  { id: "cancel", label: "Cancel", effect: "decline" },
];

/** Shortens a rehearsal draft deterministically offline: returns the curated short sample when
 *  the text matches the initial draft, else keeps the first sentence or trims cleanly within cap. */
export function shortenRehearsalDraft(current: string, initialDraft: string, shortDraft: string): string {
  const trimmed = current.trim();
  if (!trimmed || trimmed === initialDraft.trim()) return shortDraft;
  // Avoid RegExp lookbehind for macOS 11 WebKit compatibility (bundleCompatibility.test.ts).
  const firstSentence = /^([^.!?。！？]+[.!?。！？])\s+\S/.exec(trimmed)?.[1];
  if (firstSentence && firstSentence.length < trimmed.length) {
    return firstSentence;
  }
  if (trimmed.length > CUSTOM_SHORT_CAP) {
    const cut = trimmed.slice(0, CUSTOM_SHORT_CAP);
    const lastSpace = cut.lastIndexOf(" ");
    const base = lastSpace > 40 ? cut.slice(0, lastSpace) : cut;
    return `${base.replace(/[,;:\s]+$/, "")}.`;
  }
  return shortDraft;
}

export interface PracticeRehearsalEngine {
  snapshot(): RehearsalSnapshot;
  setDraft(next: string): void;
  shorten(): void;
  review(): Promise<RehearsalActionResult>;
  revise(): void;
  approve(): Promise<RehearsalActionResult>;
  cancel(): Promise<RehearsalActionResult>;
  reset(): Promise<void>;
}

/** Creates an isolated, ephemeral Practice rehearsal backed by an in-memory `InMemoryApprovalStore`.
 *  Nothing here reads or writes localStorage, app drafts, store history, providers or the network. */
export async function createPracticeRehearsal(options?: { now?: () => number }): Promise<PracticeRehearsalEngine> {
  const store = new InMemoryApprovalStore(options);
  let seq = 0;

  const initialSample = () => ({
    recipient: t("onb.practice.recipient"),
    channel: t("onb.practice.channel"),
    customerMessage: t("onb.practice.customerMsg"),
    initialDraft: t("onb.practice.initialDraft"),
    shortDraft: t("onb.practice.shortDraft"),
  });

  let state: RehearsalSnapshot = {
    phase: "edit",
    requestId: "",
    revision: 1,
    recipient: "",
    channel: "",
    customerMessage: "",
    draft: "",
    settledWords: null,
    error: null,
    notice: "",
    busy: false,
  };
  let boundWords = "";

  const openFresh = async (notice = ""): Promise<void> => {
    const sample = initialSample();
    const id = `practice-reply-${++seq}`;
    const opened = await store.open({
      id,
      kind: "reply",
      options: OPTIONS,
      detail: {
        practice: true,
        recipient: sample.recipient,
        channel: sample.channel,
        words: sample.initialDraft,
      },
    });
    if (!opened.ok) {
      throw new Error(`Could not open practice request: ${opened.refused}`);
    }
    boundWords = sample.initialDraft;
    state = {
      phase: "edit",
      requestId: opened.request.id,
      revision: opened.request.revision,
      recipient: sample.recipient,
      channel: sample.channel,
      customerMessage: sample.customerMessage,
      draft: sample.initialDraft,
      settledWords: null,
      error: null,
      notice,
      busy: false,
    };
  };

  await openFresh();

  return {
    snapshot: () => ({ ...state }),

    setDraft(next: string): void {
      if (state.phase !== "edit") return;
      const error: RehearsalError = next.length > REHEARSAL_DRAFT_LIMIT ? "too_long" : null;
      state = { ...state, draft: next, error };
    },

    shorten(): void {
      if (state.phase !== "edit") return;
      const sample = initialSample();
      const shortened = shortenRehearsalDraft(state.draft, sample.initialDraft, sample.shortDraft);
      state = {
        ...state,
        draft: shortened,
        error: shortened.length > REHEARSAL_DRAFT_LIMIT ? "too_long" : null,
        notice: t("onb.practice.saidShortened"),
      };
    },

    async review(): Promise<RehearsalActionResult> {
      if (state.phase !== "edit") return { ok: false, error: "already_settled" };
      const trimmed = state.draft.trim();
      if (!trimmed) {
        state = { ...state, error: "empty" };
        return { ok: false, error: "empty" };
      }
      if (state.draft.length > REHEARSAL_DRAFT_LIMIT) {
        state = { ...state, error: "too_long" };
        return { ok: false, error: "too_long" };
      }
      let revision = state.revision;
      if (trimmed !== boundWords) {
        const revised = await store.revise(state.requestId, {
          options: OPTIONS,
          detail: {
            practice: true,
            recipient: state.recipient,
            channel: state.channel,
            words: trimmed,
          },
        });
        if (!revised.ok) {
          state = { ...state, error: "already_settled" };
          return { ok: false, error: "already_settled" };
        }
        revision = revised.request.revision;
        boundWords = trimmed;
      }
      state = {
        ...state,
        phase: "review",
        revision,
        draft: trimmed,
        error: null,
        notice: t("onb.practice.saidReview"),
      };
      return { ok: true };
    },

    revise(): void {
      if (state.phase !== "review") return;
      state = { ...state, phase: "edit", error: null };
    },

    async approve(): Promise<RehearsalActionResult> {
      const settled = await store.decide(
        {
          requestId: state.requestId,
          optionId: "approve",
          seenRevision: state.revision,
          decidedBy: "practice-local",
          role: "owner",
        },
        { running: {} },
      );
      if (!settled.ok) {
        const error: Exclude<RehearsalError, null> = settled.refused === "changed" ? "stale_revision" : "already_settled";
        state = { ...state, error };
        return { ok: false, error };
      }
      state = {
        ...state,
        phase: "approved",
        settledWords: state.draft,
        error: null,
        notice: t("onb.practice.approvedBanner"),
      };
      return { ok: true };
    },

    async cancel(): Promise<RehearsalActionResult> {
      if (state.phase === "approved" || state.phase === "cancelled") {
        state = { ...state, error: "already_settled" };
        return { ok: false, error: "already_settled" };
      }
      const settled = await store.decide(
        {
          requestId: state.requestId,
          optionId: "cancel",
          seenRevision: state.revision,
          decidedBy: "practice-local",
          role: "owner",
        },
        { running: {} },
      );
      if (!settled.ok) {
        state = { ...state, error: "already_settled" };
        return { ok: false, error: "already_settled" };
      }
      state = {
        ...state,
        phase: "cancelled",
        settledWords: state.draft.trim() || null,
        error: null,
        notice: t("onb.practice.cancelledBanner"),
      };
      return { ok: true };
    },

    async reset(): Promise<void> {
      if (state.phase === "edit" || state.phase === "review") {
        await store.withdraw(state.requestId);
      }
      await openFresh(t("onb.practice.saidReset"));
    },
  };
}
