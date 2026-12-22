// What the team made, on the connected runtime (item 237q; runtime/made.ts). Two sources, one list:
//
// - the drafts the read of the viewed workspace already holds (shop.ts, a task's newest `draft`), from the same tasks the activity
//   log lists (`shownTasks`, so Show older brings older ones in here too, and a helper sees exactly the tasks their own read of
//   the workspace shows them). A member's post draft is a post; the daily summary a member writes for the owner is a file. A
//   reply's draft is a message to one customer, private, and stays in the activity log only: it is not something the team made
//   to keep. A draft is the task's, so it is never renamed or deleted from here;
// - since item 237q2, the pages and sheets the API keeps (`GET /v1/made`, apps/api/src/made.ts), a page at a time. The owner may
//   rename and delete those (`changeable`), the delete through the removal ask (`made.removal`, `/decision`, `made.remove`).
//
// One cursor walks both: the time and id of the last item listed (`cursorOf`), which the API's list takes as `at` and `id`. Each
// page merges the API's next page with the drafts after the cursor, newest first, and stops at the API page's last item while
// the API has more, so an item of either source is listed once and none is skipped. An API older than item 237q2 answers its list
// 404: then pages and sheets are named as kept nowhere, as before.
import { mayDecide } from "@manut/approval-core";
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import {
  MADE_KINDS,
  MADE_PAGE,
  madeNameRefusal,
  madeOrder,
  PROMO_AUDIENCES,
  PROMO_CHANNELS,
  type MadeBody,
  type MadeItem,
  type MadeKind,
  type MadeOps,
  type MadeStatus,
  type PromoAudience,
  type PromoChannel,
  type PromoPublishApproval,
  type PromoPublishExecution,
  type PromoPublishStatus,
} from "../made";
import { OpError } from "../opError";
import type { OwnerLink } from "./connections";
import { shownTasks } from "./older";
import { RemovalRequests } from "./removal";
import type { ShopAnswer } from "./shops";
import type { ShopSnapshot, ShopTask } from "./shop";
import { memberOf, taskRunning, TEAM, titleOf } from "./view";

/** A draft's job, as the kind of thing it is; a job not here is not listed. */
const KIND_OF_DRAFT: Readonly<Record<string, MadeKind>> = { post: "post", daily_summary: "file" };

/** The kinds an API older than item 237q2 keeps nowhere: pages and sheets, which only its made store keeps. */
export const CONNECTED_MISSING: readonly MadeKind[] = MADE_KINDS.filter((k) => !Object.values(KIND_OF_DRAFT).includes(k));

/** The API's list of what it keeps. */
const MADE_PATH = "/v1/made";
/** The longest cursor id the API takes, as its own check does. */
const CURSOR_ID = /^[A-Za-z0-9._:-]{1,200}$/;

/** A task's draft as an item, or null for a task with no draft of a kind listed. A task still running is `making`, and its draft so
 *  far is shown; a finished one waits for the owner, since a member here drafts and never sends. Its chat is Manut's, where the
 *  task's thread is, with the job beside it. */
function itemOf(task: ShopTask, nowMs: number): MadeItem | null {
  const draft = task.draft;
  const kind = draft ? KIND_OF_DRAFT[draft.job] : undefined;
  if (!draft || !kind || draft.at === null || draft.text === "") return null;
  const status: MadeStatus = taskRunning(task, nowMs) ? "making" : "draft";
  return {
    id: `${task.id}:draft`,
    kind,
    title: titleOf(task),
    who: draft.member || memberOf(task),
    at: draft.at / 1000,
    status,
    body: { format: kind === "post" ? "text" : "markdown", text: draft.text },
    chat: { bot: TEAM, job: task.id },
  };
}

/** Every draft the read of the viewed workspace holds, in no order (`pageOf` and `madePage` sort). */
export function madeOf(s: ShopSnapshot, nowMs: number): MadeItem[] {
  return shownTasks(s).flatMap((task) => itemOf(task, nowMs) ?? []);
}

/** Where a page starts: after the item at this time (whole milliseconds) and id. */
type Cursor = { ms: number; id: string };

/** The cursor after `item`, as the page hands it back. */
export const cursorAfter = (item: MadeItem): string => `${Math.round(item.at * 1000)}:${item.id}`;

/** The cursor `after` spells, or null for none or one this runtime did not make (a list then starts again from the newest). */
export function cursorOf(after: string | null | undefined): Cursor | null {
  const m = typeof after === "string" ? /^(\d{1,15}):(.+)$/.exec(after) : null;
  return m && CURSOR_ID.test(m[2]) ? { ms: Number(m[1]), id: m[2] } : null;
}

/** Whether `item` comes after the cursor, newest first, then by id, as `madeOrder` orders them. */
const afterCursor = (item: MadeItem, c: Cursor | null): boolean => {
  if (!c) return true;
  const ms = Math.round(item.at * 1000);
  return ms < c.ms || (ms === c.ms && item.id > c.id);
};

/** A body as the API answers one, or null for anything else. */
function bodyOf(value: unknown): MadeBody | null {
  if (!isObj(value)) return null;
  if ((value.format === "html" || value.format === "markdown") && typeof value.text === "string") return { format: value.format, text: value.text };
  if (value.format === "rows" && Array.isArray(value.rows) && value.rows.every((r) => Array.isArray(r) && r.every((c) => typeof c === "string"))) {
    return { format: "rows", rows: value.rows as string[][] };
  }
  return null;
}

/** One kept item as an item, or null for one this runtime cannot read. It was finished and kept in the app: `done`. */
export function keptItem(value: unknown, owner: boolean): MadeItem | null {
  if (!isObj(value)) return null;
  const { id, kind, name, member, taskId, createdAt } = value;
  const body = bodyOf(value.body);
  if (typeof id !== "string" || !CURSOR_ID.test(id) || (kind !== "page" && kind !== "sheet") || typeof name !== "string" ||
      typeof member !== "string" || typeof taskId !== "string" || typeof createdAt !== "number" || !Number.isFinite(createdAt) || !body) {
    return null;
  }
  return { id, kind, title: name, who: member, at: createdAt / 1000, status: "done", body, chat: { bot: TEAM, job: taskId },
    ...(owner ? { changeable: true } : {}) };
}

/** What the API keeps of the viewed workspace after the cursor: its page, `none` when there is nothing this person may read there
 *  (an API older than item 237q2, or a helper the owner does not let see chats, who sees no task either), or a thrown failure. */
export async function readKept(link: OwnerLink, shop: string, c: Cursor | null, owner: boolean):
  Promise<{ items: MadeItem[]; more: boolean } | "none" | "old_api"> {
  const query = c ? `?at=${c.ms}&id=${encodeURIComponent(c.id)}` : "";
  const answer = await link.read(shop, `${MADE_PATH}${query}`);
  if (answer.kind === "refused" && answer.status === 404 && answer.code === "not_found") return "old_api";
  if (answer.kind === "refused" && answer.code === "owner_only") return "none";
  const json = madeAnswer(answer, link, shop, false);
  if (!isObj(json) || !Array.isArray(json.items)) throw new OpError("unavailable", t("made.err.read"));
  const items = json.items.flatMap((v) => keptItem(v, owner) ?? []);
  return { items, more: json.next !== null && json.next !== undefined };
}

/** One page of the viewed workspace's items after `after`: the API's next page and the drafts after the same cursor, merged newest
 *  first, cut at `MADE_PAGE`, and at the API page's last item while the API has more. */
export async function madePage(s: ShopSnapshot, nowMs: number, link: OwnerLink | null, after: string | null | undefined):
  Promise<{ items: MadeItem[]; next: string | null; missing: MadeKind[] }> {
  const c = cursorOf(after);
  const drafts = madeOf(s, nowMs).filter((i) => afterCursor(i, c));
  const viewed = s.viewing ? s.shops?.find((part) => part.shop.id === s.viewing)?.shop : undefined;
  const kept = link && s.viewing ? await readKept(link, s.viewing, c, viewed?.role === "owner") : "none";
  const fromApi = typeof kept === "object" ? kept.items : [];
  const apiMore = typeof kept === "object" && kept.more;
  let merged = [...fromApi, ...drafts].sort(madeOrder);
  const lastApi = fromApi.length ? [...fromApi].sort(madeOrder)[fromApi.length - 1] : undefined;
  if (apiMore && lastApi) merged = merged.filter((i) => madeOrder(i, lastApi) <= 0);
  const items = merged.slice(0, MADE_PAGE);
  const more = merged.length > MADE_PAGE || apiMore;
  const last = items[items.length - 1];
  return { items, next: more && last ? cursorAfter(last) : null, missing: kept === "old_api" ? [...CONNECTED_MISSING] : [] };
}

/** What the page says when a change to an item was refused, by its code. Any other refusal is "did not make this change". */
const REFUSED: Record<string, () => string> = {
  owner_only: () => t("made.err.ownerOnly"),
  not_permitted: () => t("made.promo.ownerOnly"),
  not_found: () => t("made.err.gone"),
  made_changed: () => t("made.err.changed"),
  changed: () => t("made.promo.invalidated"),
  invalid_name: () => t("made.err.name"),
  not_settled: () => t("art.err.notSettled"),
  approval_expired: () => t("made.err.expired"),
  approval_consumed: () => t("made.promo.alreadyPublished"),
};
const refusal = (code: string): OpError => new OpError(code, (REFUSED[code] ?? (() => t("rt.change.refused")))());

const PUBLISH_OP_ID = /^pubop-[a-zA-Z0-9._-]{1,64}$/;

function parsePublishApproval(json: unknown): PromoPublishApproval | null {
  if (!isObj(json) || !isObj(json.request)) return null;
  const req = json.request;
  if (typeof req.id !== "string" || req.kind !== "public_post" || typeof req.revision !== "number" || !isObj(req.detail)) return null;
  const d = req.detail;
  if (
    d.action !== "made.publish" ||
    typeof d.madeId !== "string" ||
    typeof d.text !== "string" ||
    typeof d.channel !== "string" ||
    !(PROMO_CHANNELS as readonly string[]).includes(d.channel) ||
    typeof d.audience !== "string" ||
    !(PROMO_AUDIENCES as readonly string[]).includes(d.audience) ||
    typeof d.imageVersion !== "string" ||
    typeof d.draftRevision !== "number"
  ) {
    return null;
  }
  return {
    id: req.id,
    kind: "public_post",
    revision: req.revision,
    ...(typeof req.expiresAt === "number" ? { expiresAt: req.expiresAt } : {}),
    detail: {
      action: "made.publish",
      madeId: d.madeId,
      text: d.text,
      channel: d.channel as PromoChannel,
      audience: d.audience as PromoAudience,
      imageVersion: d.imageVersion,
      draftRevision: d.draftRevision,
    },
  };
}

/** The JSON of an answer that did what it said, or the failure to throw, in words. */
function madeAnswer(answer: ShopAnswer, link: OwnerLink, shop: string, changing: boolean): unknown {
  if (answer.kind === "ok") return answer.json;
  if (answer.kind === "left") throw link.departed(shop, answer.departure);
  if (answer.kind === "refused") throw refusal(answer.code);
  if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
  if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
  throw new OpError("unavailable", changing ? t("rt.change.noReply") : t("made.err.read"));
}

type Changes = Pick<
  MadeOps,
  | "made.rename"
  | "made.removal"
  | "made.removalDecision"
  | "made.remove"
  | "made.draftAccept"
  | "made.publishOpen"
  | "made.publishRevise"
  | "made.publishDecision"
  | "made.publishExecute"
  | "made.publishStatus"
>;
type Handlers = { [K in keyof Changes]: (p: Changes[K]["params"]) => Promise<Changes[K]["result"]> };

/** Rename, removal, private promotional draft acceptance, and the separate owner-only `public_post` publish workflow over `link`. */
export function madeHandlers(link: OwnerLink): Handlers {
  const removals = new RemovalRequests();
  /** The workspace a change names, checked with nothing sent: one of the person's, which they own. */
  const target = (shop: unknown, forPublish = false): string => {
    link.live();
    const role = typeof shop === "string" ? link.roleAt(shop) : undefined;
    if (!role) throw new OpError("not_found", t("rt.notFound"));
    if (forPublish) {
      if (!mayDecide(role, "public_post")) throw refusal("not_permitted");
    } else if (role !== "owner") {
      throw refusal("owner_only");
    }
    return shop as string;
  };
  const id = (value: unknown): string => {
    if (typeof value !== "string" || !CURSOR_ID.test(value)) throw refusal("not_found");
    return value;
  };
  return {
    "made.rename": async (p) => {
      const shop = target(p.shop);
      if (typeof p.name !== "string" || madeNameRefusal(p.name) !== null || typeof p.was !== "string") throw refusal("invalid_name");
      const json = madeAnswer(await link.write(shop, `${MADE_PATH}/rename`, { id: id(p.id), name: p.name.trim(), was: p.was }), link, shop, true);
      if (!isObj(json) || json.id !== p.id || typeof json.name !== "string") throw new OpError("unavailable", t("rt.change.unreadable"));
      return { id: p.id, name: json.name };
    },
    "made.removal": async (p) => {
      const shop = target(p.shop);
      const item = id(p.id);
      const json = madeAnswer(await link.write(shop, `${MADE_PATH}/removal`, { id: item, name: p.name }), link, shop, true);
      const approval = removals.opened(json, shop, item, { action: "made.remove", madeId: item, name: p.name });
      if (!approval) throw new OpError("unavailable", t("rt.change.unreadable"));
      return approval;
    },
    "made.removalDecision": async (p) => {
      const held = removals.get(p.approval.id);
      if (!held || held.request.revision !== p.approval.revision) throw refusal("not_settled");
      const shop = target(held.shop);
      const answer = await link.write(shop, `${MADE_PATH}/removal/decision`, {
        approval: p.approval.id, seenRevision: p.approval.revision, approve: p.approve,
      });
      // A yes whose answer was lost is on record, and its repeat hears `already_decided` with that decision. When the decision is
      // this ask's own yes, it settles the held ask as the first answer would have; a recorded no, or a decision that is not
      // this ask's, falls through and is refused as before. The delete that follows is still gated by the API.
      if (p.approve && answer.kind === "refused" && answer.code === "already_decided" && isObj(answer.json) &&
          removals.decided(p.approval.id, { decision: answer.json.decision }, true)) return {};
      const json = madeAnswer(answer, link, shop, true);
      if (!removals.decided(p.approval.id, json, p.approve)) throw new OpError("unavailable", t("rt.change.unreadable"));
      return {};
    },
    "made.remove": async (p) => {
      const held = removals.get(p.ask);
      if (!held?.approved) throw refusal("not_settled");
      if (held.request.expiresAt! <= Date.now()) throw refusal("approval_expired");
      const shop = target(held.shop);
      const json = madeAnswer(await link.write(shop, `${MADE_PATH}/remove`, { id: held.target, approval: p.ask }), link, shop, true);
      if (!isObj(json) || json.id !== held.target) throw new OpError("unavailable", t("rt.change.unreadable"));
      // Spent: a second press finds nothing approved and is refused here, before anything is sent.
      removals.consumed(p.ask);
      return { id: held.target };
    },
    "made.draftAccept": async (p) => {
      const shop = target(p.shop);
      const item = id(p.id);
      const json = madeAnswer(
        await link.write(shop, `${MADE_PATH}/draft/accept`, {
          id: item,
          text: p.text,
          imageVersion: p.imageVersion,
          draftRevision: p.draftRevision,
        }),
        link,
        shop,
        true,
      );
      if (!isObj(json) || json.id !== item || typeof json.draftRevision !== "number" || typeof json.acceptedAt !== "number") {
        throw new OpError("unavailable", t("rt.change.unreadable"));
      }
      const revised = isObj(json.revisedApproval) && typeof json.revisedApproval.id === "string" && typeof json.revisedApproval.revision === "number"
        ? { id: json.revisedApproval.id, revision: json.revisedApproval.revision }
        : undefined;
      return { id: item, draftRevision: json.draftRevision, acceptedAt: json.acceptedAt, dispatchCount: 0, ...(revised ? { revisedApproval: revised } : {}) };
    },
    "made.publishOpen": async (p) => {
      const shop = target(p.shop, true);
      const item = id(p.id);
      const json = madeAnswer(
        await link.write(shop, `${MADE_PATH}/publish/open`, {
          id: item,
          text: p.text,
          channel: p.channel,
          audience: p.audience,
          imageVersion: p.imageVersion,
          draftRevision: p.draftRevision,
        }),
        link,
        shop,
        true,
      );
      const approval = parsePublishApproval(json);
      if (!approval) throw new OpError("unavailable", t("rt.change.unreadable"));
      return approval;
    },
    "made.publishRevise": async (p) => {
      const shop = target(p.shop, true);
      const json = madeAnswer(
        await link.write(shop, `${MADE_PATH}/publish/revise`, {
          approval: p.approval,
          text: p.text,
          imageVersion: p.imageVersion,
          draftRevision: p.draftRevision,
        }),
        link,
        shop,
        true,
      );
      const approval = parsePublishApproval(json);
      if (!approval) throw new OpError("unavailable", t("rt.change.unreadable"));
      return approval;
    },
    "made.publishDecision": async (p) => {
      const shop = target(p.shop, true);
      const answer = await link.write(shop, `${MADE_PATH}/publish/decision`, {
        approval: p.approval,
        seenRevision: p.seenRevision,
        approve: p.approve,
      });
      if (p.approve && answer.kind === "refused" && answer.code === "already_decided" && isObj(answer.json) && isObj(answer.json.decision)) {
        const dec = answer.json.decision as { requestId: string; optionId: string; seenRevision: number; decidedBy: string; role: string; decidedAt: number };
        if (dec.optionId === "publish" && typeof answer.json.opId === "string") {
          return { decision: dec, opId: answer.json.opId };
        }
      }
      const json = madeAnswer(answer, link, shop, true);
      if (!isObj(json) || !isObj(json.decision)) throw new OpError("unavailable", t("rt.change.unreadable"));
      return {
        decision: json.decision as { requestId: string; optionId: string; seenRevision: number; decidedBy: string; role: string; decidedAt: number },
        ...(typeof json.opId === "string" ? { opId: json.opId } : {}),
      };
    },
    "made.publishExecute": async (p) => {
      const shop = target(p.shop, true);
      const item = id(p.id);
      if (!PUBLISH_OP_ID.test(p.opId)) throw refusal("not_settled");
      const json = madeAnswer(
        await link.write(shop, `${MADE_PATH}/publish/execute`, {
          id: item,
          approval: p.approval,
          seenRevision: p.seenRevision,
          opId: p.opId,
        }),
        link,
        shop,
        true,
      );
      if (!isObj(json) || json.opId !== p.opId || json.status !== "published_simulated" || typeof json.publishedAt !== "number") {
        throw new OpError("unavailable", t("rt.change.unreadable"));
      }
      return json as unknown as PromoPublishExecution;
    },
    "made.publishStatus": async (p) => {
      const shop = target(p.shop, true);
      if (!PUBLISH_OP_ID.test(p.opId)) throw refusal("not_found");
      const json = madeAnswer(await link.read(shop, `${MADE_PATH}/publish/status?opId=${encodeURIComponent(p.opId)}`), link, shop, false);
      if (!isObj(json) || json.opId !== p.opId || typeof json.status !== "string") {
        throw new OpError("unavailable", t("made.err.read"));
      }
      return json as unknown as PromoPublishStatus;
    },
  };
}

