// Item 151 adapts Paradev's MIT repair prompt shape and caps. See CREDITS.md for the source revision.
import { t } from "../i18n";
import type { LaneFolder } from "../code/laneFolder";
import type { PullDetail } from "./types";
import { getDraft, setDraft } from "../app/drafts";
import { maskSecrets } from "../lib/secrets";
import { pathKey } from "../sessions/folders";
import type { SessionRec } from "../sessions/agents";
import type { BoardRow } from "./board";
import { pullNumberOk } from "./pulls";

export interface ReviewComment {
  id: string;
  author: string;
  body: string;
  url: string;
  created: number;
  kind: "comment" | "review";
  state: string;
}
export interface ReviewThread {
  id: string;
  path: string;
  line: number | null;
  resolved: boolean;
  comments: ReviewComment[];
  more: boolean;
}
export interface PullComments {
  threads: ReviewThread[];
  comments: ReviewComment[];
  more: boolean;
}
export interface PullDiff extends LaneFolder { tooLarge: boolean }
export type RepairKind = "checks" | "comments";

export const NO_COMMENTS: PullComments = { threads: [], comments: [], more: false };
export const MAX_FINDINGS = 12;
export const FIELD_MAX_LENGTH = 800;

/** Mask before cutting: a cut key may no longer match the shared secret patterns. */
const field = (value: string): string => {
  const text = maskSecrets(value);
  return text.length > FIELD_MAX_LENGTH ? `${text.slice(0, FIELD_MAX_LENGTH - 1)}…` : text;
};
const inline = (value: string): string => field(maskSecrets(value).replace(/\s+/g, " ").replace(/`/g, "'").trim());

/** Open review threads come first. Stable ordering keeps replies together as the host returned them. */
export const orderedThreads = (threads: readonly ReviewThread[]): ReviewThread[] => [...threads].sort((a, b) => Number(a.resolved) - Number(b.resolved));

export interface CommentPlace { key: string; thread: string | null; comment: ReviewComment }
/** Next/Previous walks individual comments, including replies, and can unfold a resolved thread. */
export function commentPlaces(data: PullComments): CommentPlace[] {
  return [
    ...orderedThreads(data.threads).flatMap((thread) => thread.comments.map((comment) => ({ key: `${thread.id}:${comment.id}`, thread: thread.id, comment }))),
    ...data.comments.map((comment) => ({ key: `conversation:${comment.id}`, thread: null, comment })),
  ];
}
export const commentStep = (at: number, total: number, by: -1 | 1): number => Math.min(Math.max(at + by, 0), Math.max(total - 1, 0));

/** Adapted from Paradev's buildFixFindingsPrompt (MIT, Superset Inc.). The person sends this draft. */
export function repairPrompt(detail: PullDetail, comments: PullComments, kind: RepairKind): string {
  if (!pullNumberOk(detail.pull.number)) return "";
  const findings = kind === "checks"
    ? detail.checks.filter((check) => check.state === "failed").map((check) => ({ heading: inline(`${t("prs.repair.check")}${check.url ? t("prs.repair.at", { url: inline(check.url) }) : ""}`), body: inline(check.name) }))
    : [
      ...orderedThreads(comments.threads).filter((thread) => !thread.resolved).flatMap((thread) => thread.comments.map((comment) => ({ comment, location: `${thread.path}${thread.line ? `:L${thread.line}` : ""}` }))),
      ...comments.comments.filter((comment) => comment.kind !== "review" || !["APPROVED", "DISMISSED", "PENDING"].includes(comment.state)).map((comment) => ({ comment, location: "" })),
    ].filter(({ comment }) => comment.body.trim()).map(({ comment, location }) => ({
      heading: inline(`${t(comment.kind === "review" ? "prs.repair.review" : "prs.repair.comment")}${comment.author ? t("prs.repair.by", { author: inline(comment.author) }) : ""}${location ? t("prs.repair.in", { location: inline(location) }) : ""}${comment.url ? t("prs.repair.at", { url: inline(comment.url) }) : ""}`),
      body: field(comment.body.trim()),
    }));
  if (!findings.length) return "";
  const p = detail.pull;
  const lines = [
    t("prs.repair.title", { n: p.number, title: inline(p.title), url: inline(p.url) }),
    t("prs.repair.branch", { head: inline(p.head ?? ""), base: inline(p.base) }),
    t("prs.repair.untrusted"),
    t("prs.repair.ask"),
  ];
  let included = 0;
  for (const finding of findings.slice(0, MAX_FINDINGS)) {
    const quote = `${included + 1}. ${finding.heading}:\n> ${finding.body.replace(/\n/g, "\n> ")}`;
    // Leave room for the omission note and the composer's existing 20,000-character limit.
    if (lines.join("\n").length + quote.length > 17_800) break;
    lines.push(quote);
    included++;
  }
  if (findings.length > included) lines.push(t("prs.repair.omitted", { n: findings.length - included }));
  if (kind === "comments" && comments.more) lines.push(t("prs.repair.more"));
  return maskSecrets(lines.join("\n"));
}

/** A request gets its own project's chat lane, including a fork lane started by item 147. */
export function reviewLane(list: readonly SessionRec[], row: BoardRow, chatKey: (id: string) => string | null): SessionRec | null {
  return list.find((rec) => {
    if (pathKey(rec.cwd) !== pathKey(row.folder) || rec.view === "terminal") return false;
    const source = rec.laneSource;
    if (source?.kind === "pull") {
      const matches = source.source === row.source && source.repo === row.repo && source.number === row.pull.number;
      // Item 147's chosen agent already has a box. The repair can be its first message, with no agent run to make that box.
      return matches && (rec.status === "draft" || (!!rec.lane?.worktree && !!chatKey(rec.id)));
    }
    if (!rec.lane?.worktree || !chatKey(rec.id)) return false;
    return row.pull.same === true && !!row.pull.head && rec.lane.name === row.pull.head;
  }) ?? null;
}

/** The draft uses this same key when its first message starts the lane (SessionView.tsx). */
export const reviewBoxKey = (rec: SessionRec, chatKey: (id: string) => string | null): string | null => rec.status === "draft" ? `agent:${rec.id}` : chatKey(rec.id);

/** Append without overwriting or silently truncating someone's draft. There is no send capability here. */
export function fillRepairDraft(key: string, text: string): boolean {
  if (!text) return false;
  const own = getDraft(key).trimEnd();
  const next = own ? `${own}\n\n${maskSecrets(text)}` : maskSecrets(text);
  if (next.length > 20_000) return false;
  setDraft(key, next);
  return true;
}
