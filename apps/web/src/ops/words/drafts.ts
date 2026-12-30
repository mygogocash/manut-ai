import type { JobKind } from "@manut/shop-jobs";
import { ApiError, type WorkerDraft, type WorkerJobEnding } from "../../api";
import { formatDate } from "../../format";
import { auditReasonText } from "./audit";
import { errorText } from "./errors";
import { memberName, memberRole, moneyText } from "./helpers";

export { memberName, memberRole };

/// The Drafts page: what Nam, Pim and Ton did for one shop (docs/pilot-api.md, "Workers' drafts"), newest first. A draft is
/// only a draft: the page says so on every one, and nothing on it sends anything. A reply goes out only when its owner approves
/// it. The words of a draft are not shown: the console shows counts, states and times, never message text. A code or a member this
/// console does not know yet is shown as it is, never dropped. Sentences that hold a name or a figure are functions.
export const draftsWords = {
  nav: "Drafts",
  title: "Drafts",
  intro:
    "What Nam, Pim and Ton did for this workspace, newest first: who had each job, how it ended and what it cost. Every draft is only a draft: it has not been sent to anyone, and nothing on this page sends it. A reply goes out only when its owner approves it. The words of a draft are not shown in this console.",
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading drafts",
  empty: "Nobody on the team has worked for this workspace yet.",
  emptyHint: "A job starts with POST /v1/admin/workers/run.",
  noShops: "No workspaces yet.",
  older: "Show older jobs",
  loadingOlder: "Loading older jobs",
  listLabel: (shop: string) => `${shop}'s worker jobs`,
  unavailable: "The API could not read this workspace's jobs. Try again.",
  shopUnavailable: "The API could not read this workspace's record. Try again.",

  // One job
  notSent: "Not sent",
  notSentNote: "This is a draft. It has not been sent to anyone.",
  noDraft: "No draft was written.",
  notWritten: "No draft yet.",
  passed: (from: string, to: string) => `${memberName(from)} passed this job to ${memberName(to)}.`,
  /// The job's task id, for looking its records up, as the audit page names the ids an entry is about.
  task: (id: string) => `task ${id}`,
  cost: (satang: number) => `Model cost ${moneyText(satang)}`,
} as const;

/// Plain-words labels for every registered job kind. Typed against `JobKind` from `@manut/shop-jobs` so a new kind with no
/// words fails the type check.
const JOB_KINDS: Readonly<Record<JobKind, string>> = {
  reply: "Reply to a customer",
  post: "Post",
  daily_summary: "Sales summary",
  books_sheet: "Books to Google Sheets",
  page: "Page",
  price_sheet: "Price list",
};

export function jobKindText(kind: string): string {
  return Object.hasOwn(JOB_KINDS, kind) ? JOB_KINDS[kind as JobKind] : kind;
}

/// How a job stands, as a tag. A state a newer API sends is shown as it is.
export function jobEndingTag(ending: WorkerJobEnding, ownerName: string): { label: string; className: string } {
  switch (ending.state) {
    case "running":
      return { label: "Running", className: "tag run" };
    case "done":
      return { label: "Done", className: "tag ok" };
    case "failed":
      return { label: "Failed", className: "tag err" };
    case "awaiting_owner":
      return { label: `Waiting for ${ownerName}`, className: "tag warn" };
    case "handed_over":
      return { label: `Passed to ${memberName(ending.to)}`, className: "tag" };
    case "cancelled":
      return { label: "Cancelled", className: "tag" };
    default:
      return { label: String((ending as { state?: unknown }).state ?? "Unknown"), className: "tag" };
  }
}

/// Why a job failed, in plain words. The job's own codes first; the attempt's (`budget`, `silent`, `deadline`) keep the
/// audit page's words, and any other code is shown as it is.
const JOB_REASONS: Readonly<Record<string, string>> = {
  not_connected: "The workspace's LINE connection to that customer is gone.",
  not_my_job: "It was not this member's job, and it could not be passed on.",
  empty_draft: "The model wrote nothing, so there is no draft.",
  not_configured: "No model is set up yet.",
  provider_error: "The model provider did not answer.",
  memory_unavailable: "What the team knows about the workspace could not be read.",
  payments_unavailable: "The workspace's recorded payments could not be read.",
  vault_unavailable: "The workspace's connections could not be read.",
  unknown: "It ended without saying why.",
};

export function jobReasonText(reason: string): string {
  return Object.hasOwn(JOB_REASONS, reason) ? JOB_REASONS[reason]! : auditReasonText(reason);
}

/// One line on how a job that did not simply finish stands, or null for one that did.
export function jobEndingNote(ending: WorkerJobEnding): string | null {
  switch (ending.state) {
    case "running":
      return "Still working on it.";
    case "failed":
      return jobReasonText(typeof ending.reason === "string" ? ending.reason : "unknown");
    case "awaiting_owner":
      return "Asked for an approval and stopped until it is answered.";
    case "handed_over":
      return `${memberName(ending.to)} has not taken it up yet.`;
    case "cancelled":
      return "It was stopped before it finished.";
    default:
      return null;
  }
}

/// What a draft is about: the message a reply answers and the day a summary covers, or null when it names neither.
export function jobAboutText(about: WorkerDraft["about"]): string | null {
  const parts: string[] = [];
  if (about?.messageId) parts.push(`Answers message ${about.messageId}`);
  if (about?.date) {
    parts.push(`Sales on ${Number.isNaN(Date.parse(about.date)) ? about.date : formatDate(new Date(about.date).toISOString())}`);
  }
  return parts.length === 0 ? null : parts.join(" · ");
}

/// What sending a reply would take. Never a way to send it from here: the owner approves a reply before anything is sent, and
/// the console has no button to propose or send one. Only a reply has such a note.
export function draftSendText(send: WorkerDraft["send"], ownerName: string): string | null {
  if (!send || send.kind !== "reply") return null;
  if (send.answer === "ask") {
    return `${ownerName} approves a reply before anything is sent.`;
  }
  if (send.answer === "draft_only") {
    return "The workspace's LINE connection is still in practice mode, so a reply can only be drafted for now.";
  }
  return null;
}

/// What the API said to reading a shop's jobs that read nothing: its own two 503s in words, and the console's usual
/// words for the rest.
export function draftsErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "drafts_unavailable") return draftsWords.unavailable;
    if (error.code === "shop_unavailable") return draftsWords.shopUnavailable;
  }
  return errorText(error);
}
