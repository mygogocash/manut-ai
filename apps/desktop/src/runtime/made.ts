// What the team made (item 237q; the canvas's Artifacts board, docs/design/redesign/flows/more.md "Artifacts"): every post, page,
// sheet and file a member wrote, newest first, each traceable to the job and the chat it came from. The design is at the top of
// docs/decisions/237q-artifacts-all.md. Practice reads its sample jobs (runtime/mock/seed.ts, `made` on a job); the connected
// runtime reads the drafts its read of the workspace already holds (runtime/http/made.ts, the same tasks the activity log lists)
// and, since item 237q2, the pages and sheets the API keeps (`GET /v1/made`, docs/decisions/237q2-artifacts-rest.md). A kind a
// runtime keeps nowhere is named in `missing`, so the page says so rather than show an empty filter as if the team had made none.
//
// Listing changes nothing. Sharing an item is the publish ask's (artifactAsks.ts): `sharePlanOf` turns an item into the exact
// page the ask shows, and names the item and the version it is (`source`, item 1132a), which the ask holds and item 1132b draws.
// Nothing is published until that ask is settled with a yes. Copy copies what the item shows, and
// Download saves the same. Rename and Delete (item 237q2) are for an item the person may change (`changeable`); Delete goes
// through the removal ask (removalIntent.ts), which names the exact item, and a post or a page that went out stays where it went.

import { MAX_TITLE, sourceOk, titleOk, utf8Bytes, type PageKind, type SharePlan } from "./artifacts";
import type { RemovalApproval } from "./removalIntent";

/** What the team makes, in the order the filter chips show them. */
export const MADE_KINDS = ["post", "page", "sheet", "file"] as const;
export type MadeKind = (typeof MADE_KINDS)[number];

/** Where an item stands: still being made, written and waiting for the owner (nothing went out), finished and kept in the app,
 *  or out in public. */
export type MadeStatus = "making" | "draft" | "done" | "live";

/** What an item holds, as the person reads it: words (plain, Markdown or HTML), or a sheet's rows, its first row the header. */
export type MadeBody = { format: "text" | "markdown" | "html"; text: string } | { format: "rows"; rows: string[][] };

export interface MadeItem {
  /** stable across reads, so a cursor and an opened item survive a reload */
  id: string;
  kind: MadeKind;
  title: string;
  /** the member who made it, by bot name */
  who: string;
  /** when it last changed, in seconds */
  at: number;
  status: MadeStatus;
  /** what it holds, or null while it is still being made or where the runtime keeps no copy of it */
  body: MadeBody | null;
  /** the chat it came from: the member whose chat to open, and the job its canvas shows; null where there is none */
  chat: { bot: string; job: string | null } | null;
  /** whether the person may rename and delete it (item 237q2): an item the runtime keeps as its own record, in a workspace the
   *  person owns. A task's draft is the task's, and a helper sees and does not change, so neither is. Absent means no. */
  changeable?: boolean;
}

/** The most items one read answers: the board's "50 at a time" (flows/more.md, Edge cases). */
export const MADE_PAGE = 50;
/** The most items the page holds at once. Past it the page stops asking for more and says the list shows the newest only. */
export const MADE_HELD_MAX = 1000;

/** Existing public channels supported for promotional copy publication (UX B03, #1154). No new channels are created. */
export const PROMO_CHANNELS = ["facebook_page", "instagram_feed", "line_oa_broadcast"] as const;
export type PromoChannel = (typeof PROMO_CHANNELS)[number];

/** Explicit public audience labels shown in the separate `public_post` publish review. */
export const PROMO_AUDIENCES = ["public_followers", "line_friends", "public_shop_visitors"] as const;
export type PromoAudience = (typeof PROMO_AUDIENCES)[number];

export interface PromoPublishApproval {
  id: string;
  kind: "public_post";
  revision: number;
  expiresAt?: number;
  detail: {
    action: "made.publish";
    madeId: string;
    text: string;
    channel: PromoChannel;
    audience: PromoAudience;
    imageVersion: string;
    draftRevision: number;
  };
}

export interface PromoPublishExecution {
  opId: string;
  approval: string;
  madeId: string;
  revision: number;
  draftRevision: number;
  channel: PromoChannel;
  audience: PromoAudience;
  imageVersion: string;
  status: "published_simulated";
  publishedAt: number;
  dispatchCount: 1;
  standingGrant: false;
  again?: boolean;
}

export interface PromoPublishStatus {
  opId: string;
  approval?: string;
  madeId?: string;
  revision?: number;
  draftRevision?: number;
  channel?: PromoChannel;
  audience?: PromoAudience;
  imageVersion?: string;
  status: "pending" | "published_simulated" | "declined" | "expired" | "not_found";
  publishedAt: number | null;
  dispatchCount: number;
  standingGrant?: false;
}

export interface MadeOps {
  /** The viewed workspace's items, newest first, `MADE_PAGE` at a time: those after the item `after` names (null or absent for
   *  the newest), and what to ask after for the next page (an item's id in Practice, a cursor of time and id on Connected; the
   *  page passes it back as it is), or null at the end. `shop` is the workspace they were read for.
   *  `missing` names the kinds this runtime keeps nowhere yet. `older` is `more` when the workspace has older work the runtime has
   *  not read yet (Show older, `jobs.older`), as `jobs.list` says it. `stamp` names the collection the page was cut from: it changes when
   *  an item is added, removed or changed, so a page read later that carries another stamp was cut from a different collection and the
   *  list starts again from the newest (the cursor is an item, and an item that changed may have moved before it). */
  "made.list": {
    params: { after?: string | null };
    result: { shop: string | null; items: MadeItem[]; next: string | null; missing: MadeKind[]; older?: "more" | "end"; stamp?: string };
  };
  /** Renames item `id` of workspace `shop` to `name`, only while its name is still `was`, the name the person saw; refused
   *  `made_changed` when it is not, `invalid_name` for a name `madeNameRefusal` refuses, `owner_only` for a helper. */
  "made.rename": { params: { shop: string; id: string; name: string; was: string }; result: { id: string; name: string } };
  /** Opens the removal ask for item `id`, named `name`, of workspace `shop`: an approval-core approval naming that item alone. */
  "made.removal": { params: { shop: string; id: string; name: string }; result: RemovalApproval };
  "made.removalDecision": { params: { approval: RemovalApproval; approve: boolean }; result: Record<string, never> };
  /** Deletes the item ask `ask` named, once that ask was settled with a yes, and only once. */
  "made.remove": { params: { ask: string }; result: { id: string } };
  /** Accepts or saves a private promotional draft locally (UX B03, #1154). Zero public dispatch and zero publish approval. */
  "made.draftAccept": {
    params: { shop: string; id: string; text: string; imageVersion: string; draftRevision: number };
    result: { id: string; draftRevision: number; acceptedAt: number; dispatchCount: 0; revisedApproval?: { id: string; revision: number } };
  };
  /** Opens a separate owner-only `public_post` publish review naming exact channel, audience, text and image version. */
  "made.publishOpen": {
    params: {
      shop: string;
      id: string;
      text: string;
      channel: PromoChannel;
      audience: PromoAudience;
      imageVersion: string;
      draftRevision: number;
    };
    result: PromoPublishApproval;
  };
  /** Revises an open `public_post` approval after the private draft changes, invalidating older revisions. */
  "made.publishRevise": {
    params: { shop: string; approval: string; text: string; imageVersion: string; draftRevision: number };
    result: PromoPublishApproval;
  };
  /** Settles an open `public_post` approval once with exact `seenRevision` (`mayDecide("owner", "public_post")`). */
  "made.publishDecision": {
    params: { shop: string; approval: string; seenRevision: number; approve: boolean };
    result: { decision: { requestId: string; optionId: string; seenRevision: number; decidedBy: string; role: string; decidedAt: number }; opId?: string };
  };
  /** Executes a settled, owner-approved `public_post` once (simulated dispatch; idempotent reconciliation by `opId`). */
  "made.publishExecute": {
    params: { shop: string; id: string; approval: string; seenRevision: number; opId: string };
    result: PromoPublishExecution;
  };
  /** Read-only status lookup by `opId` to reconcile an uncertain publish outcome without re-dispatching. */
  "made.publishStatus": {
    params: { shop: string; opId: string };
    result: PromoPublishStatus;
  };
}

/** Why `name` cannot be an item's name, or null when it can: the one rule the API keeps for an item's name (`isMadeName`,
 *  apps/api/src/made-store.ts), an artifact link's title rule, so any item can be shared under its own name. */
export function madeNameRefusal(name: string): "empty" | "too_long" | "control" | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "empty";
  if (trimmed.length > MAX_TITLE) return "too_long";
  return titleOk(trimmed) ? null : "control";
}

/** What Download saves (item 237q2): exactly what Copy gives (`copyText`), with the file's kind from what the item holds. A page
 *  is saved as its code, as written: nothing is drawn or run to make the file. Null for an item with nothing to save yet. */
export function downloadOf(item: Pick<MadeItem, "body" | "title">): { name: string; ext: MadeExt; text: string } | null {
  const text = copyText(item);
  if (text === null || !item.body) return null;
  const ext: MadeExt = item.body.format === "rows" ? "tsv" : item.body.format === "html" ? "html" : item.body.format === "markdown" ? "md" : "txt";
  // The shell takes the name as a suggestion and keeps only a plain file name of it; a title is never a path.
  const name = item.title.replace(/[\\/:*?"<>|\x00-\x1f\x7f-\x9f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE).trim();
  return { name: name || "manut", ext, text };
}

/** The file kinds Download saves, which the shell's save command takes (src-tauri/src/csv_save.rs, `TEXT_EXTS`). */
export type MadeExt = "txt" | "md" | "html" | "tsv";

/** Newest first, then by id, so two items made in the same second keep one order on every read. */
export const madeOrder = (a: MadeItem, b: MadeItem): number => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** One page of `all`: the `MADE_PAGE` items after the one `after` names, and the id to ask after next, or null at the end. An
 *  `after` that names no item (it went away since) starts again from the newest rather than skip the whole list. */
export function pageOf(all: readonly MadeItem[], after: string | null | undefined): { items: MadeItem[]; next: string | null; stamp: string } {
  const sorted = [...all].sort(madeOrder);
  const from = after ? sorted.findIndex((i) => i.id === after) + 1 : 0;
  const items = sorted.slice(from, from + MADE_PAGE);
  const last = items[items.length - 1];
  return { items, next: last && from + MADE_PAGE < sorted.length ? last.id : null, stamp: stampOf(sorted) };
}

/** A short name for the collection `sorted` (id and last change of each item, in order): FNV-1a over those, in hex. Two collections that
 *  differ in what they hold or in when an item last changed do not share one, short of a 32-bit collision, which would only show a page
 *  cut from a changed list, as before the stamp existed. */
function stampOf(sorted: readonly MadeItem[]): string {
  let h = 0x811c9dc5;
  for (const i of sorted) {
    for (const ch of `${i.id}@${i.at}|`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  }
  return `${sorted.length}-${h.toString(16)}`;
}

/** What Copy puts on the clipboard: exactly the words the item shows, and a sheet's rows as tab-separated lines, which paste into
 *  any spreadsheet as cells. Null for an item with nothing shown yet. */
export function copyText(item: Pick<MadeItem, "body">): string | null {
  const b = item.body;
  if (!b) return null;
  if (b.format === "rows") return b.rows.map((r) => r.map((c) => c.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
  return b.text;
}

/** A sheet's rows as a Markdown table, a cell's pipe and line breaks escaped so a cell stays one cell. */
export function markdownTable(rows: readonly (readonly string[])[]): string {
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const cell = (c: string | undefined) => (c ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
  const line = (r: readonly string[]) => `| ${Array.from({ length: width }, (_, i) => cell(r[i])).join(" | ")} |`;
  const [head, ...rest] = rows;
  return [line(head), `|${" --- |".repeat(width)}`, ...rest.map(line)].join("\n");
}

/** The page the publish ask shows for `item`, for the workspace `shop`, or null for an item with nothing to publish yet. A post,
 *  a file and a sheet go out as Markdown, a page as what it is. Its source is the item and the version shown (item 1132a): the item's
 *  id and when it last changed, so the link says which item and version it opens. The ask then holds exactly this. An item whose id
 *  or time the API would not take as a source (`sourceOk`) is shared without one, as every page was before item 1132a, rather than
 *  refused: the ask then shows no source and the publish sends none. */
export function sharePlanOf(item: Pick<MadeItem, "body" | "title" | "id" | "at">, shop: string): SharePlan | null {
  const b = item.body;
  if (!b) return null;
  const kind: PageKind = b.format === "html" ? "html" : "markdown";
  const text = b.format === "rows" ? markdownTable(b.rows) : b.text;
  const title = item.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE).trim();
  const source = { made: item.id, at: item.at };
  return { shop, title, kind, text, bytes: utf8Bytes(text), ...(sourceOk(source) ? { source } : {}) };
}
