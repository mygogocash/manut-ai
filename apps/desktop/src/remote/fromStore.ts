// The store as a paired phone reaches it: its chats reduced to what project.ts shows (fromStore), and the four things a
// phone may have done (storeActions), each through the store's own action that the Mac's buttons use. Allow once and No
// go through `settleApproval` (chat/cards/respond.ts), exactly as the ask card's buttons do, with the phone's device id as
// who decided, so approval-core's rule that an ask settles once holds for the phone as for the Mac. That entry also lets one
// answer at a time through for an ask: a phone that presses while the Mac's card, a notification or another window is answering
// the same ask waits and hears what became of it (item 163e). An answer goes
// through `respondClarify`, and Stop through `interrupt`, for that chat.
import { phonePlain } from "../chat/cards/plain";
import { settleApproval, settleQuestionOutcome } from "../chat/cards/respond";
import type { ApprovalChoice, ClarifyAnswers } from "../lib/protocol";
import { type AppState, type ApprovalItem, type ClarifyItem, type Store, askFrom, askOpen } from "../state/store";
import type { ChatSource, SourceItem } from "./project";
import type { ChatSources, MacActions } from "./serve";
import { splitMedia, fileName } from "../chat/parts/mediaLines";

function approvalOf(chat: AppState["chats"][string], item: ApprovalItem): SourceItem {
  const from = item.subagent?.name ?? item.shop?.name;
  // The card's plain sentence as a phone may be told it (item 309c): built from the title and the step's kind alone, so no
  // path of the step reaches the phone that its title did not already carry.
  const plain = phonePlain(item);
  return {
    kind: "approval",
    id: item.request_id,
    ts: item.ts,
    open: askOpen(chat.items, item),
    title: item.title,
    ...(plain ? { plain } : {}),
    command: item.command,
    ...(item.cwd ? { cwd: item.cwd } : {}),
    ...(item.plan ? { plan: item.plan } : {}),
    // An ask the person may only pass on to the shop's owner is decided by no one here, phone or not.
    choices: item.passOn ? [] : item.choices,
    ...(item.outdated ? { outdated: true } : {}),
    ...(item.resolved ? { resolved: item.resolved } : {}),
    ...(item.expired ? { expired: item.expired } : {}),
    ...(from ? { from } : {}),
  };
}

function questionOf(chat: AppState["chats"][string], item: ClarifyItem): SourceItem {
  return {
    kind: "clarify",
    id: item.request_id,
    ts: item.ts,
    open: askOpen(chat.items, item),
    question: item.question,
    ...(item.choices?.length ? { choices: item.choices } : {}),
    ...(item.multi ? { multi: true } : {}),
    ...(item.questions?.length
      ? { questions: item.questions.map((q) => ({ id: q.qid, question: q.question, ...(q.choices?.length ? { choices: q.choices } : {}), ...(q.multi_select ? { multi: true } : {}) })) }
      : {}),
    ...(item.answer !== undefined ? { answered: true } : {}),
    ...(item.expired ? { expired: item.expired } : {}),
    ...(item.subagent?.name ? { from: item.subagent.name } : {}),
  };
}

/** One chat of the store as a phone may see it. */
export function sourceOf(state: AppState, key: string): ChatSource | null {
  const chat = state.chats[key];
  if (!chat) return null;
  const items: SourceItem[] = [];
  let updatedAt = 0;
  for (const item of chat.items) {
    updatedAt = Math.max(updatedAt, item.ts);
    if (item.kind === "user" || item.kind === "assistant") {
      // A message still held on the Mac (the steer queue) has not been sent; the phone sees what the chat holds.
      // A row still preparing its hand-over, or one that failed, never reached the agent: showing it would let the phone match it to
      // a delivery, drop its own outgoing entry with the file and Try again, and show an ordinary message nobody received
      // (CodeRabbit, PR 537). A row appears once `local.handoff` clears `preparing`.
      if (!item.held && !(item.kind === "user" && (item.preparing || item.error))) {
        const files = item.files ?? [];
        const pictures = [
          ...files.flatMap((f, index) => f.kind === "image" && /\.(png|jpe?g|webp)$/i.test(f.name) ? [{ index, name: f.name }] : []),
          ...splitMedia(item.text).paths.flatMap((path, index) => /\.(png|jpe?g|webp)$/i.test(path) ? [{ index: files.length + index, name: fileName(path) }] : []),
        ];
        // A file that is not a picture shows by its name alone (item 343b): its words stay on the Mac.
        const named = files.flatMap((f) => (f.kind === "file" ? [{ name: f.name }] : []));
        // The person's message as the agent's session holds it (item 343b): waiting behind its turn, or taken, with when. Only
        // the agent's own events set these (the store's `wait`, and `readAt` from the turn that started with it or the agent's
        // `message.taken`): a time of 0 says only that a history read back was running, and a steer's mark is the steer's
        // acceptance rather than a read, so neither is a Seen.
        const seenAt = item.kind === "user" && !item.wait && !item.steered && item.readAt !== undefined && item.readAt > 0 ? item.readAt : null;
        const queued = item.kind === "user" && item.wait === "queued";
        items.push({ kind: "message", id: item.id, role: item.kind, text: item.text, ts: item.ts, ...(pictures.length ? { pictures } : {}), ...(named.length ? { files: named } : {}), ...(seenAt !== null ? { seenAt } : {}), ...(queued ? { queued: true as const } : {}) });
      }
    } else if (item.kind === "approval") items.push(approvalOf(chat, item));
    else if (item.kind === "clarify") items.push(questionOf(chat, item));
  }
  return { key, title: askFrom(state, key), working: !!chat.turn, step: chat.turn?.status || null, updatedAt, items };
}

/** The store's chats, read fresh on every call, so a phone always gets what the Mac shows now. */
export function fromStore(store: Pick<Store, "getState">): ChatSources {
  return {
    list: () => {
      const state = store.getState();
      return Object.keys(state.chats)
        .map((key) => sourceOf(state, key))
        .filter((c): c is ChatSource => c !== null && c.items.length > 0)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    get: (chat) => sourceOf(store.getState(), chat),
  };
}

function approvalItem(store: Pick<Store, "getState">, chat: string, ask: string): ApprovalItem | null {
  const item = store.getState().chats[chat]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === ask);
  return item ?? null;
}

/** Outcome of re-checking a store approval's active revision, openness, workspace scope, and permission before answering. */
export type StoreApprovalRecheck =
  | { readonly ok: true; readonly item: ApprovalItem; readonly revision: number }
  | { readonly ok: false; readonly reason: "gone" | "closed" | "not_permitted" | "outdated" | "wrong_workspace" | "not_offered" }
  | { readonly ok: false; readonly reason: "changed"; readonly activeRevision: number };

/** Re-checks a paired-Mac approval against the live desktop store before accepting a phone decision so closed, pass-on-only,
 *  outdated, revised, or cross-workspace requests fail closed without dispatching a second or unauthorized action. */
export function recheckStoreApproval(
  store: Pick<Store, "getState">,
  chat: string,
  ask: string,
  choice: ApprovalChoice,
  expected?: { readonly revision?: number; readonly shopId?: string | null },
): StoreApprovalRecheck {
  const state = store.getState();
  const chatState = state.chats[chat];
  const item = chatState?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === ask) ?? null;
  if (!chatState || !item) return { ok: false, reason: "gone" };
  if (!askOpen(chatState.items, item)) return { ok: false, reason: "closed" };
  if (item.outdated) return { ok: false, reason: "outdated" };
  // A helper's pass-on-only ask cannot be decided from a paired phone even if raw choices still list options.
  if (item.passOn) return { ok: false, reason: "not_permitted" };
  const currentShop = state.shops?.current;
  const targetShop = expected?.shopId ?? item.shop?.id;
  if (targetShop !== undefined && targetShop !== null) {
    if (item.shop && item.shop.id !== targetShop) return { ok: false, reason: "wrong_workspace" };
    if (currentShop !== undefined && currentShop !== targetShop) return { ok: false, reason: "wrong_workspace" };
  }
  const activeRevision = item.revision ?? 1;
  if (expected?.revision !== undefined && activeRevision !== expected.revision) {
    return { ok: false, reason: "changed", activeRevision };
  }
  if (!item.choices.includes(choice)) return { ok: false, reason: "not_offered" };
  return { ok: true, item, revision: activeRevision };
}

/** What a phone may have the Mac do, through the store. */
export function storeActions(store: Pick<Store, "getState" | "actions">): MacActions {
  const settlePhoneApproval = async (chat: string, ask: string, choice: "once" | "deny", by: string): Promise<string | null> => {
    const item = approvalItem(store, chat, ask);
    if (!item) return "gone";
    // Fail closed before calling settleApproval when the ask is pass-on-only or requires a newer build.
    if (item.passOn) return "not_offered";
    if (item.outdated) return "outdated";
    const currentShop = store.getState().shops?.current;
    // Bind workspace-scoped asks to the active desktop workspace so switching shops blocks stale phone clicks.
    const opts = item.shop && currentShop !== undefined ? { from: "phone" as const, shop: item.shop.id } : { from: "phone" as const };
    return settleApproval(store, chat, item, choice, by, opts);
  };
  return {
    allowOnce: (chat, ask, by) => settlePhoneApproval(chat, ask, "once", by),
    decline: (chat, ask, by) => settlePhoneApproval(chat, ask, "deny", by),
    answer: async (chat, ask, answer) => {
      const item = store.getState().chats[chat]?.items.find((i): i is ClarifyItem => i.kind === "clarify" && i.request_id === ask);
      if (!item) return "gone";
      // through the question's one settlement (item 265), so the phone, the card and a lane's window never all send an answer. A question
      // someone else answered or that ended reads as it did before: nothing more for the phone to do.
      const settled = await settleQuestionOutcome(store, chat, item, answer as string | ClarifyAnswers, { from: "phone" });
      return settled.kind === "accepted" || settled.kind === "elsewhere" ? null : settled.words;
    },
    stop: async (chat) => {
      if (!store.getState().chats[chat]?.turn) return "no_turn";
      await store.actions.interrupt(chat);
      return null;
    },
  };
}
