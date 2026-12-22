// Manut's update feed on the Manut page (item 333a; docs/design/redesign/flows/chat.md, "The Manut page", step 4;
// docs/pilot-api.md, "Manut's updates"): short posts from the team about what already happened at the shop. The shapes live here
// beside the runtime, and `OpMap` in lib/protocol.ts extends `UpdateOps`, so a runtime that does not answer the op does not compile.
//
// A post is one fixed sentence per kind from the dictionaries (`mfeed.kind.<kind>`), filled with counts only: the API keeps counts,
// ids, codes and times and nothing anyone typed, so no customer's words can reach the page through it. Kit's coding jobs are this
// Mac's own and never the cloud's: the page adds them from the lanes it already knows (pages/updates.ts), and they are posted nowhere.

/** The kinds the API posts (apps/api/src/update-store.ts, `UPDATE_KINDS`). */
export const CLOUD_KINDS = [
  "job.done",
  "job.failed",
  "routine.done",
  "routine.failed",
  "night.replied",
  "team.paused_long",
  "device.new",
  "budget.near",
  // Manut's daily summary (item 333b), written with the model while the owner has it on, and the one fixed line said instead
  // when the AI budget was the reason there is none.
  "summary",
  "summary.skipped",
] as const;
export type CloudKind = (typeof CLOUD_KINDS)[number];

/** The members a cloud post can be from (`UPDATE_MEMBERS`). */
export const CLOUD_MEMBERS = ["manut", "nam", "pim", "ton"] as const;

/** What a click opens: a job's page, a routine, one of the app's pages, or (Kit's, this Mac's own) a coding lane. */
export type UpdateOpens = { task: string } | { routine: string } | { page: "people" | "team" | "budget" } | { lane: string };

/** One post. `at` is when it happened (ms). `params` hold counts, ids, codes and times only. */
export interface UpdatePost {
  id: string;
  kind: CloudKind | "kit.done" | "kit.stopped";
  /** the member's id, as the team list names it (`manut` is the lead) */
  member: string;
  at: number;
  opens: UpdateOpens;
  params: Record<string, string | number>;
  /** A daily summary's own words (`summary` alone), which the API masked and capped. Every other kind says its fixed sentence. */
  text?: string;
}

export interface UpdateOps {
  /** A page of the posts of the shop the switcher shows, newest first, that the person's role there may see, with the id to ask the
   *  next page before (`next`, null at the end). `no_shop` while they are in none. */
  "updates.list": { params: { before?: string }; result: { shop: string; posts: UpdatePost[]; next: string | null } };
  /** Manut's daily summary switch for the shop the switcher shows (item 333b): the owner's alone, so a helper is told only that it is
   *  not theirs (`summary: null`) and the API is not asked. */
  "updates.summary": { params: Record<string, never>; result: { shop: string; summary: SummarySwitch | null } };
  /** The owner turns the summary on or off, or moves its hour. Answers the switch as the API kept it. */
  "updates.setSummary": { params: { shop: string; on?: boolean; hour?: number; minute?: number; language?: SummaryLanguage };
    result: { shop: string; summary: SummarySwitch } };
}

/** The languages a summary can be written in (apps/api/src/summary-store.ts, `SUMMARY_LANGUAGES`). */
export const SUMMARY_LANGUAGES = ["en", "ja", "ko", "zh", "th"] as const;
export type SummaryLanguage = (typeof SUMMARY_LANGUAGES)[number];

/** The summary language for a language of the app: each of the app's dictionaries is one of the summary's, so the owner reads the
 *  summary in the words they read the app in. A language the summary cannot be written in falls back to English. */
export function summaryLanguageOf(appLang: string): SummaryLanguage {
  return (SUMMARY_LANGUAGES as readonly string[]).includes(appLang) ? (appLang as SummaryLanguage) : "en";
}

/** The daily summary's switch: off by default, at 08:00 in the shop's zone. `maxDailySatang` is the most one day's summary can cost
 *  (the call's token caps at the model's price), null when the API cannot say. */
export interface SummarySwitch {
  on: boolean;
  hour: number;
  minute: number;
  timeZone: string;
  /** Absent or null until there is a saved setting whose zone can be used for exports. */
  updatedAt?: string | null;
  language: SummaryLanguage;
  maxDailySatang: number | null;
}

/** The most posts a page asks for at once. */
export const UPDATES_PAGE = 50;
