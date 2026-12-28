// Manut's proactive job suggestions (item 383e; docs/pilot-api.md, "Manut's job suggestions"): at most one
// suggestion at a time in Manut's main chat, derived from Bangkok dates and what the team already knows, waiting
// for the owner's word. Like the consent and answer-style ops, the shapes live here beside the runtime, and
// `OpMap` in `src/lib/protocol.ts` extends `SuggestionOps` so every runtime adapter must implement them.
import type { SentGiven } from "../lib/protocol";

export type SuggestionEvent = "new_year" | "valentine" | "songkran" | "mothers_day" | "double_11" | "double_12";

export type JobSuggestion =
  | {
      key: string;
      reason: "upcoming_date";
      event: SuggestionEvent;
      daysUntil: number;
      job: { kind: "post"; member: "pim" };
    }
  | {
      key: string;
      reason: "yesterday_sales";
      day: string;
      job: { kind: "daily_summary"; member: "ton" };
    }
  | {
      key: string;
      reason: "waiting_customer";
      waitingCount: number;
      customerName?: string;
      job: { kind: "reply"; member: "nam" };
    };

export const SUGGESTION_KEY_RE = /^[a-zA-Z0-9_.:-]{1,128}$/;

export interface SuggestionAcceptResult {
  shop: string;
  job: { kind: string; member: string };
  task_id: string;
  already?: boolean;
  /** The chat of its own created for the accepted suggestion, listed in Recents and kept across reloads. */
  thread_id?: string;
  /** The kept owner message and given-work line, used when opening or falling back to an unkept chat line. */
  user?: { id: string; text: string; ts: number };
  given?: SentGiven;
}

export interface SuggestionOps {
  /** Reads at most one live job suggestion for the active owned workspace; null when none or switched off. */
  "chat.suggestion": {
    params: { shop?: string };
    result: { shop: string | null; suggestion: JobSuggestion | null };
  };
  /** Persists "Not yet" for `key` on `shop` so Manut does not repeat the same suggestion after reload. */
  "chat.suggestion.dismiss": {
    params: { shop: string; key: string };
    result: { ok: true; key: string };
  };
  /** Accepts `key` on `shop`, sending ONLY `{ key, requestId, expectedShop }` so the API computes and starts the job. */
  "chat.suggestion.accept": {
    params: { shop: string; key: string; request_id: string };
    result: SuggestionAcceptResult;
  };
}
