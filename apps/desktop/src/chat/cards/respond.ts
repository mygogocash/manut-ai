// How an ask is answered from a button, kept in one place so that every button that settles an approval goes the same
// way: the chat's ask card (Cards.slot.tsx), which Needs you draws too, Approve on a notification (state/store.ts), the
// paired phone (src/remote/fromStore.ts), Kit's dial (sessions/sessions.ts) and a lane's own window (src/windows/owner.ts) all call
// settleApproval, which is the store's own respondApproval, and the runtime settles each approval once. There is no second way round.
//
// This is also where an ask is guarded (item 163e, docs/second-window.md "An ask appears once and settles once"). Several surfaces
// can show one ask at once, so before anything is awaited the ask is judged against the store's own item (still open, the choice
// offered, the shop the caller saw still the current one, what the caller saw still what is shown) and reserved by its identity. A
// second choice for an ask that is being answered waits for that answer and then reports what became of the ask, never a second
// request. This guard decides nothing: the runtime and approval-core stay the final judge, and a request that gets through is the
// same respondApproval it always was. The guard only keeps a second one from being made while the first is on its way, and says
// truthfully who won.
import type { Key } from "../../i18n";
import { t } from "../../i18n";
import { errText } from "../../lib/errText";
import type { ApprovalChoice, ClarifyAnswers } from "../../lib/protocol";
import { shopAskLines } from "../../lib/shops";
import { askOpen } from "../../state/selectors";
import type { AnswerRun, ReviseRun } from "../../state/createStore";
import { ASK_WORDS_MAX, askWords } from "../../lib/askWords";
import { maskSecrets, revealHidden } from "../../lib/secrets";
import { runtimeKind, startedRuntime } from "../../runtime";
import { sharedHttpHost } from "../../runtime/http";
import type { ApprovalItem, AppState, AskExpiry, ClarifyItem, Store } from "../../state/store";
import { askDisplay } from "../../windows/askDisplay";
import { windowQuestionParts } from "../../windows/questionParts";
import { personAnswered } from "../../measures/dial";
import { answerTicket, recordAnswer } from "../../app/answers";
import { ALLOW_LABEL } from "./answerButtons";
import {
  deriveDeliveryStage,
  getOperationRecord,
  hasUncertainOperation,
  reconcileLedgerOperation,
  recordOperation,
  type FetchedOperationStatus,
  type OperationRecord,
} from "./reconcileOp";

// The card's buttons and the words of its settled line are data a lane's own window draws too, which must not reach this module (item
// 221c): they live in answerButtons.ts and are named here as before.
export { ALLOW_LABEL, ANSWER_BUTTONS, buttonId, type CardButton } from "./answerButtons";

/** The words of a line for an ask that stopped waiting with no answer from this app. */
export const EXPIRED_LABEL: Record<AskExpiry, Key> = {
  timeout: "card.timedOut",
  resolved: "card.answeredElsewhere",
  cancelled: "card.notAnswered",
};

/** Honest label for an expired approval card, naming phone or web link when known instead of generic "Answered elsewhere" (item 363). */
export function expiredLabel(item: Pick<ApprovalItem, "expired" | "expiredNote" | "decidedVia">): string {
  if (item.expiredNote) return item.expiredNote;
  if (item.expired === "resolved") {
    if (item.decidedVia === "phone") return t("card.answeredOnPhone");
    if (item.decidedVia === "link") return t("card.answeredFromLink");
  }
  return item.expired ? t(EXPIRED_LABEL[item.expired]) : t("card.notAnswered");
}


/** Runs a respond action. The store marks a card answered only after the runtime said ok, so a card that is still
 *  open afterwards was not answered; then this returns the store's error text, or a plain fallback when the store
 *  has none. A card that is gone has nothing left to answer. */
export async function respond(store: { getState(): Pick<AppState, "chats" | "lastError"> }, bot: string, id: string, run: () => Promise<void>): Promise<string | null> {
  await run();
  const st = store.getState();
  const it = st.chats[bot]?.items.find((i) => i.id === id);
  const done = it?.kind === "approval" ? !!it.resolved : it?.kind === "clarify" ? it.answer !== undefined : true;
  return done ? null : st.lastError || t("card.notTaken");
}

// ---- one settlement at a time ---------------------------------------------------------------

/** Why a settlement was turned away with nothing sent, or refused by the runtime with the ask still waiting. */
type Refused =
  /** this app cannot answer the ask (a kind or a state it does not know) */
  | "outdated"
  /** the choice is not one the ask offers */
  | "not_offered"
  /** the caller's view was made under another shop than the current one */
  | "stale_shop"
  /** what the caller saw of the ask is no longer what is shown (it was revised or replaced) */
  | "stale_view"
  /** the lane's asks are answered in another window, not on this surface */
  | "held_elsewhere"
  /** the person may not answer it now (a helper's hours ended, their access changed or could not be checked), as the caller knows */
  | "not_allowed"
  /** the runtime did not take it, or this app could not tell it to */
  | "not_taken";

/** What a settlement came to, said so that the caller knows who won. A null from `respond` does not: it is also what a card that is
 *  already answered, and one that has gone, reads as. */
export type Settlement =
  /** the runtime took this caller's choice */
  | { readonly kind: "accepted"; readonly choice: ApprovalChoice }
  /** The ask is over and this caller's answer did not make it so: someone else settled it (`how` "decided", with their `choice` and,
   *  for a paired phone, its `by`), it ended with no answer ("ended": timed out, withdrawn, revised, its turn over, with optional `code`),
   *  or it is no longer here ("gone"). `words` are the card's own for it. */
  | { readonly kind: "elsewhere"; readonly how: "decided" | "ended" | "gone"; readonly words: string; readonly choice?: ApprovalChoice; readonly by?: string; readonly code?: string }
  /** nothing was taken, and the ask still waits (or never could be answered here) */
  | { readonly kind: "refused"; readonly why: Refused; readonly words: string }
  /** An answer went out and none came back, or the call failed after it began: it may have been taken. Never read as taken, never as
   *  lost, and never sent again for it; the ask is read again to find out. */
  | { readonly kind: "unknown"; readonly words: string };

/** Where a press was made, for the checks only that surface needs. Absent for the app's own code (Kit's dial). */
type From = "card" | "notification" | "phone" | "window";

export interface SettleOptions {
  readonly from?: From;
  /** The shop the caller's view was made under. Refused when the person's current shop is another. */
  readonly shop?: string | null;
  /** What the caller saw of the ask, checked against the store's own item before anything is sent: null while it still holds, otherwise
   *  why not. A second window gives the render receipt's check here. */
  readonly seen?: (canonical: ApprovalItem) => string | null;
  /** Why the person may not answer the ask at this moment, in words, or null when they may. It is read each time the ask is judged, so also
   *  after a wait for another answer, and between Change's new words and their answer (Needs you, item 380d). */
  readonly barred?: (canonical: ApprovalItem) => string | null;
  /** Runs once the ask is reserved and before anything is sent. A second window publishes "pending" here, so every view shows the
   *  answer on its way before it goes. The ask is judged again after it. If it throws, nothing is sent. */
  readonly beforeSend?: () => Promise<void>;
  /** True only for a single second-window retry after `laneOwner` held the prior lost answer for `RECONCILE_MS` and verified the ask still waits. */
  readonly afterWindowReconcile?: boolean;
}

/** The runtime's words for a request that is over because someone decided it first, and for one that is over with no one's decision. */
const DECIDED = new Set(["already_decided"]);
const ENDED = new Set(["changed", "superseded", "expired", "not_found"]);
/** What the HTTP runtime says when no answer came back at all (runtime/http/answer.ts). */
const NO_REPLY = "unknown";
/** What the core says of an answer it decided whose delivery to the agent failed (item 216, `sessions/coreAnswer.ts`). Decided,
 *  so never this caller's to send again, and not known to have reached the agent: read as an answer whose fate is unknown. */
const UNDELIVERED = "undelivered";

type Pending = Promise<Settlement>;
// By the store's own actions object, so every wrapper of one store shares one book and two stores never share a reservation.
const books = new WeakMap<object, Map<string, Pending>>();

const bookOf = (store: Pick<Store, "actions">): Map<string, Pending> => {
  let book = books.get(store.actions);
  if (!book) books.set(store.actions, (book = new Map()));
  return book;
};

/** An ask's identity: the chat, the request the runtime knows it by and its generation (a reopened ask has a new one and its own reservation), written so no two triples can run together. */
const askKey = (bot: string, requestId: string, askGen?: number): string => JSON.stringify([bot, requestId, askGen ?? null]);

/** What an answer needs to be counted once it is taken (item 362, "You answered N today" on Needs you): the card's own shop (or the current workspace) and
 *  which session of the app it began in, both read before the first await (CodeRabbit rules 4 and 5), so an answer that finishes after a
 *  switch of workspace still counts for the one it was given in, and one that finishes after a sign-out counts for nothing. */
const beginAnswer = (store: Store2, shop?: string) => ({ workspace: shop ?? store.getState().shops?.current ?? "", ticket: answerTicket() });

/** Counts a person's answer that the runtime took. Only an answer a person gave counts (every surface passes `from`; Kit's dial never does).
 *  Bookkeeping after the fact: it decides and sends nothing, and whatever it does can never change what the answer came to. */
function countAnswer(began: { readonly workspace: string; readonly ticket: number }, key: string, from: From | undefined): void {
  if (from === undefined) return;
  try {
    recordAnswer(began.workspace, key, Date.now(), began.ticket);
  } catch {
    /* the answer was taken; a count that could not be kept is only a missing line on a page */
  }
}

const elsewhere = (how: "decided" | "ended" | "gone", words: string, who: { choice?: ApprovalChoice; by?: string; code?: string } = {}): Settlement => ({
  kind: "elsewhere",
  how,
  words,
  ...(who.choice ? { choice: who.choice } : {}),
  ...(who.by ? { by: who.by } : {}),
  ...(who.code ? { code: who.code } : {}),
});

/** What an ask that is no longer open reads as: who settled it and how, or that it ended, in the words its closed card says. */
function closed(item: ApprovalItem, code?: string): Settlement {
  if (item.resolved) {
    const words =
      item.decidedVia === "phone"
        ? t("card.answeredOnPhone")
        : item.decidedVia === "link"
          ? t("card.answeredFromLink")
          : t(ALLOW_LABEL[item.resolved]);
    return elsewhere("decided", words, { choice: item.resolved, ...(item.decidedBy ? { by: item.decidedBy } : {}), ...(code ? { code } : {}) });
  }
  if (item.expired) return elsewhere(item.expired === "resolved" ? "decided" : "ended", expiredLabel(item), ...(code ? [{ code }] : []));
  return elsewhere("ended", t("card.notAnswered"), ...(code ? [{ code }] : []));
}

type Store2 = Pick<Store, "getState" | "actions">;
const canonical = (store: Store2, bot: string, id: string): { item: ApprovalItem | null; items: AppState["chats"][string]["items"] } => {
  const items = store.getState().chats[bot]?.items ?? [];
  return { item: items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === id) ?? null, items };
};

/** Everything checked before an answer is sent, from the store's own item and never the caller's copy of it. Only reads, so what it
 *  refuses is exact: nothing was sent. The settlement is the caller's answer when it turns it away; the item otherwise. */
function judge(store: Store2, bot: string, item: Pick<ApprovalItem, "id" | "revision">, choice: ApprovalChoice, opts: SettleOptions): ApprovalItem | Settlement {
  const { item: now, items } = canonical(store, bot, item.id);
  if (!now) return elsewhere("gone", t("card.notAnswered"));
  if (!askOpen(items, now)) return closed(now);
  // An ask whose words can be changed (item 237n) is answered only at the revision the caller showed. Every such ask starts at 1, so a
  // caller that names none showed the first words, and an answer to them never settles words changed since.
  if (now.revision !== undefined && (item.revision ?? 1) !== now.revision) return { kind: "refused", why: "stale_view", words: t("rt.ask.changed") };
  // only the surface that holds an ask's buttons may use them: an answer from another is not taken, however it got there
  if ((opts.from === "card" || opts.from === "notification") && askDisplay(bot) === "elsewhere") return { kind: "refused", why: "held_elsewhere", words: t("card.heldElsewhere") };
  if (now.outdated) return { kind: "refused", why: "outdated", words: t("rt.updateToAnswer") };
  // An ask of a shop where the person's role may not decide it offers no answer, and its card says who may in words of its own
  // (the runtime says the same when asked): those words are the reason, in place of a plain "not offered".
  if (!now.choices.includes(choice)) return { kind: "refused", why: "not_offered", words: shopAskLines(now).only ?? t("rt.ask.notOffered") };
  const barred = opts.barred?.(now) ?? null;
  if (barred !== null) return { kind: "refused", why: "not_allowed", words: barred };
  // a stand-in store with no shops has no shop to be current
  if (opts.shop !== undefined && store.getState().shops?.current !== opts.shop) return { kind: "refused", why: "stale_shop", words: t("card.notTaken") };
  if (opts.seen && opts.seen(now) !== null) return { kind: "refused", why: "stale_view", words: t("rt.ask.changed") };
  // Never re-dispatch an approval whose prior attempt lost its acknowledgment until reconciled via Check status (#1153),
  // except a single explicit second-window retry after `laneOwner` completed its `RECONCILE_MS` wait while still open.
  if (!(opts.from === "window" && opts.afterWindowReconcile) && hasUncertainOperation(bot, now.request_id, now.shop?.id, store.actions, now.revision ?? 1)) {
    return { kind: "unknown", words: t("card.stage.unconfirmed") };
  }
  return now;
}

/** What the store says of the ask now that the request is over, with the runtime's own result and word for it. The runtime took it or
 *  it did not; the card says whether someone else settled it first. */
function after(store: Store2, bot: string, id: string, choice: ApprovalChoice, run: AnswerRun | undefined): Settlement {
  const { item: now } = canonical(store, bot, id);
  if (run?.ok) return { kind: "accepted", choice };
  // A stand-in store that answers nothing, whose card is marked answered with this choice, was taken.
  if (run === undefined && now?.resolved === choice) return { kind: "accepted", choice };
  const said = store.getState().lastError;
  // the core's own word comes first: the agent's `prompt.expired` that says the same may already have closed the card
  if (run && !run.ok && run.code === UNDELIVERED) return { kind: "unknown", words: said || t("card.notDelivered") };
  const code = run && !run.ok ? run.code : undefined;
  if (!now) return elsewhere("gone", said || t("card.notAnswered"), ...(code ? [{ code }] : []));
  if (now.resolved || now.expired) return closed(now, code);
  const words = said || t("card.notTaken");
  if (code && DECIDED.has(code)) return elsewhere("decided", words, { code });
  if (code && ENDED.has(code)) return elsewhere("ended", words, { code });
  if (code === NO_REPLY) return { kind: "unknown", words };
  return { kind: "refused", why: "not_taken", words };
}

type Asked = Pick<ApprovalItem, "id" | "request_id" | "ask_gen" | "revision" | "shop">;

async function send(store: Store2, bot: string, item: Asked, choice: ApprovalChoice, by: string | undefined, opts: SettleOptions): Promise<Settlement> {
  if (opts.beforeSend) {
    try {
      await opts.beforeSend();
    } catch {
      return { kind: "refused", why: "not_taken", words: t("card.notTaken") };
    }
    // the ask may have been revised or answered while that ran, and nothing has been sent yet
    try {
      const again = judge(store, bot, item, choice, opts);
      if (again.kind !== "approval") return again;
    } catch {
      return { kind: "refused", why: "not_taken", words: t("card.notTaken") };
    }
  }
  let run: AnswerRun | undefined;
  try {
    // The generation goes only when the card carries one, so a call without it keeps the exact arguments it always had.
    // The revision goes only for an ask that has one (item 237n), and then it is the one judged above: the runtime decides at it.
    const at = canonical(store, bot, item.id).item?.revision;
    run = await (at !== undefined
      ? store.actions.respondApproval(item.request_id, choice, bot, by, item.ask_gen, at)
      : item.ask_gen !== undefined
      ? store.actions.respondApproval(item.request_id, choice, bot, by, item.ask_gen)
      : by
        ? store.actions.respondApproval(item.request_id, choice, bot, by)
        : store.actions.respondApproval(item.request_id, choice, bot));
  } catch (e) {
    // respondApproval says what happened instead of throwing, so this is a call that failed after it may have begun
    return { kind: "unknown", words: errText(e) };
  }
  return after(store, bot, item.id, choice, run);
}

/** Settles approval `item` of chat `bot` with `choice` through the store's respondApproval, exactly as each of the card's buttons does,
 *  and says what became of it. `by` names who decided when it was not the person at this Mac: a paired phone's device id, once its
 *  passkey answer checked out (src/remote/serve.ts).
 *
 *  One answer per ask at a time. The judging and the reservation happen before the first await, so two surfaces that press at once
 *  cannot both pass: the second waits for the first, then reports what became of the ask. If the first was refused with the ask still
 *  waiting, the second's own choice gets its turn; if its reply never came, the second hears that it is unknown and sends nothing. */
export async function settleApprovalOutcome(
  store: Store2,
  bot: string,
  item: Asked,
  choice: ApprovalChoice,
  by?: string,
  opts: SettleOptions = {},
): Promise<Settlement> {
  const began = beginAnswer(store, item.shop?.id ?? canonical(store, bot, item.id).item?.shop?.id);
  const settled = await oneAtATime(store, bot, item, () => judge(store, bot, item, choice, opts), () => send(store, bot, item, choice, by, opts));
  // item 212: a person's answer (every surface passes `from`, Kit's dial never does) is counted when the ask had reached them
  // without the dial having looked (src/measures/dial.ts). Nothing is decided or sent by it.
  if (settled.kind === "accepted" && opts.from !== undefined) personAnswered(bot, item.request_id);
  // item 362: the same answer, counted for Needs you's "You answered N today" (app/answers.ts), once for the ask
  if (settled.kind === "accepted") countAnswer(began, askKey(bot, item.request_id, item.ask_gen), opts.from);
  // item #1153: record uncertain / approved operations in the bounded reconciliation ledger so reload or duplicate tap never resends.
  const live = canonical(store, bot, item.id).item;
  const shopId = live?.shop?.id ?? item.shop?.id;
  if (settled.kind === "unknown") {
    recordOperation(
      {
        operationId: item.request_id,
        requestId: item.request_id,
        revision: live?.revision ?? item.revision ?? 1,
        bot,
        ...(shopId ? { shopId } : {}),
        stage: "unknown",
        note: settled.words,
      },
      store.actions,
    );
  } else if (settled.kind === "accepted" && choice === "once") {
    const stage = deriveDeliveryStage({ delivery: live?.delivery ?? null, actionState: live?.delivery ? undefined : "approved" });
    recordOperation(
      {
        operationId: item.request_id,
        requestId: item.request_id,
        revision: live?.revision ?? item.revision ?? 1,
        bot,
        ...(shopId ? { shopId } : {}),
        stage,
        ...(live?.resolvedAt !== undefined ? { decidedAt: live.resolvedAt } : {}),
      },
      store.actions,
    );
  } else if (settled.kind === "accepted") {
    const stage =
      choice === "deny"
        ? "failed"
        : deriveDeliveryStage({ delivery: live?.delivery ?? null, actionState: live?.delivery ? undefined : "approved" });
    reconcileLedgerOperation(
      bot,
      item.request_id,
      {
        operationId: item.request_id,
        stage,
        ...(choice === "deny" ? { note: t(ALLOW_LABEL.deny) } : {}),
        ...(live?.resolvedAt !== undefined ? { decidedAt: live.resolvedAt } : {}),
      },
      shopId,
    );
  }
  return settled;
}

/** Maps a reconciled operation stage explicitly to honest user-facing copy (never mislabels failed or accepted as sent once). */
export function reconcileStatusText(
  record: Pick<OperationRecord, "stage" | "note">,
  live?: Pick<ApprovalItem, "resolved" | "sendFailed"> | null,
): string {
  switch (record.stage) {
    case "delivered":
    case "read":
      return t("card.reconciledSent");
    case "accepted":
      return t("card.stage.waiting");
    case "failed":
      if (live?.sendFailed) return revealHidden(maskSecrets(live.sendFailed));
      if (live?.resolved === "deny") return t(ALLOW_LABEL.deny);
      return record.note ? revealHidden(maskSecrets(record.note)) : t("card.sendRefused");
    case "unknown":
      return t("card.reconciledStillUnknown");
  }
}

export interface CheckApprovalStatusOptions {
  /** Optional read-only refresher for callers or tests; never writes or switches views. */
  readonly refresh?: () => Promise<FetchedOperationStatus | null | void>;
}

/** Read-only status reconciliation for an existing approval operation after lost acknowledgment or reopen (item #1153, UX B02).
 *  Forces a fresh read without switching views away from Needs you and without ever calling respondApproval or reviseApproval. */
export async function checkApprovalStatus(
  store: Pick<Store, "getState"> & { actions: Partial<Pick<Store["actions"], "rereadAsks" | "reloadBots">> },
  bot: string,
  item: Pick<ApprovalItem, "id" | "request_id" | "revision" | "shop">,
  opts?: CheckApprovalStatusOptions,
): Promise<{ readonly record: OperationRecord; readonly reconciled: boolean; readonly text: string }> {
  const initialLive = store.getState().chats[bot]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === item.id) ?? null;
  const initialShopId = initialLive?.shop?.id ?? item.shop?.id;
  const existing =
    getOperationRecord(bot, item.request_id, initialShopId) ??
    recordOperation({
      operationId: item.request_id,
      requestId: item.request_id,
      revision: initialLive?.revision ?? item.revision ?? 1,
      bot,
      ...(initialShopId ? { shopId: initialShopId } : {}),
      stage: deriveDeliveryStage({ delivery: initialLive?.delivery ?? null }),
    });

  let fetchedFromHost: FetchedOperationStatus | null = null;
  try {
    if (opts?.refresh) {
      const out = await opts.refresh();
      if (out) fetchedFromHost = { ...out, operationId: existing.operationId };
    } else if (runtimeKind() === "http") {
      const setting = startedRuntime();
      if (setting.mode === "connected") {
        const out = await sharedHttpHost(setting.origin).checkOperationStatus(existing.operationId);
        if (out) fetchedFromHost = { ...out, operationId: existing.operationId };
      }
    } else if (typeof store.actions.rereadAsks === "function") {
      await store.actions.rereadAsks();
    } else if (typeof store.actions.reloadBots === "function") {
      await store.actions.reloadBots();
    }
  } catch {
    /* offline or unreachable check preserves unknown state without fabricating a result */
  }

  const live = store.getState().chats[bot]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === item.id) ?? null;
  const shopId = live?.shop?.id ?? initialShopId;
  let fetched: FetchedOperationStatus | null = fetchedFromHost;
  if (!fetched && live) {
    if (live.resolved) {
      if (live.resolved === "deny") {
        fetched = {
          operationId: existing.operationId,
          stage: "failed",
          note: t(ALLOW_LABEL.deny),
          ...(live.resolvedAt !== undefined ? { decidedAt: live.resolvedAt } : {}),
        };
      } else if (live.sendFailed) {
        fetched = {
          operationId: existing.operationId,
          stage: "failed",
          note: live.sendFailed,
          ...(live.resolvedAt !== undefined ? { decidedAt: live.resolvedAt } : {}),
        };
      } else {
        const stage = deriveDeliveryStage({
          delivery: live.delivery ?? null,
          actionState: live.delivery ? undefined : "approved",
        });
        fetched = {
          operationId: existing.operationId,
          stage,
          ...(live.resolvedAt !== undefined ? { decidedAt: live.resolvedAt } : {}),
        };
      }
    } else if (live.expired) {
      fetched = {
        operationId: existing.operationId,
        stage: "failed",
        note: expiredLabel(live),
      };
    } else {
      fetched = {
        operationId: existing.operationId,
        stage: "unknown",
      };
    }
  }

  const updated = fetched
    ? (reconcileLedgerOperation(bot, item.request_id, fetched, shopId) ?? existing)
    : existing;
  const reconciled = updated.stage === "delivered" || updated.stage === "read" || updated.stage === "failed";
  return { record: updated, reconciled, text: reconcileStatusText(updated, live) };
}

/** The one reservation every answer to an ask takes, its buttons and its Change alike (item 237n), so two presses at once never both
 *  send. A press that finds another on its way waits for it and reports what became of the ask; if the first was refused with the ask
 *  still waiting, this one gets its turn. `check` judges the ask from the store's own item and `run` is the request. */
async function oneAtATime(store: Store2, bot: string, item: Asked, check: () => ApprovalItem | Settlement, run: () => Promise<Settlement>): Promise<Settlement> {
  const book = bookOf(store);
  const key = askKey(bot, item.request_id, item.ask_gen);
  for (let waiting = book.get(key); waiting; waiting = book.get(key)) {
    const first = await waiting;
    if (first.kind === "accepted") {
      const now = canonical(store, bot, item.id).item;
      const words =
        now?.decidedVia === "phone"
          ? t("card.answeredOnPhone")
          : now?.decidedVia === "link"
            ? t("card.answeredFromLink")
            : now?.resolved
              ? t(ALLOW_LABEL[now.resolved])
              : t(ALLOW_LABEL[first.choice]);
      return elsewhere("decided", words, { choice: now?.resolved ?? first.choice, ...(now?.decidedBy ? { by: now.decidedBy } : {}) });
    }
    if (first.kind === "elsewhere" || first.kind === "unknown") return first;
  }
  // No await since the book was read: nothing else has run, so what is judged here is what is reserved.
  const judged = check();
  if (judged.kind !== "approval") return judged;
  let done!: (settled: Settlement) => void;
  const pending = new Promise<Settlement>((resolve) => (done = resolve));
  book.set(key, pending);
  let settled: Settlement;
  try {
    settled = await run();
  } catch (e) {
    settled = { kind: "unknown", words: errText(e) };
  } finally {
    book.delete(key);
  }
  done(settled);
  return settled;
}

// ---- Change: new words, then the answer (item 237n) -------------------------------------------

/** Why a Change was refused at the runtime with the ask unchanged, by the runtime's code: the words for each. */
const CHANGE_REFUSED: Record<string, Key> = {
  changed: "card.change.changed",
  bad_request: "card.change.bad",
};

export type ReviseOutcome =
  | { readonly kind: "revised"; readonly revision: number; readonly words: string }
  | Exclude<Settlement, { readonly kind: "accepted" }>;

/** Revises a waiting approval's words through `approval.revise` (`reviseTransition`) WITHOUT settling or sending it
 *  (item #1152, UX B01). Takes the same `oneAtATime` reservation as `settleApprovalOutcome` so a concurrent button press
 *  cannot settle the prior revision; returning a stale-view refusal to any waiter forces it to re-judge against the new revision. */
export async function reviseOnly(
  store: Store2,
  bot: string,
  item: Asked & { readonly revision: number },
  raw: string,
  opts: SettleOptions = {},
): Promise<ReviseOutcome> {
  const words = askWords(raw);
  if (!words.ok) return { kind: "refused", why: "not_taken", words: t(words.why === "empty" ? "card.change.empty" : "card.change.tooLong", { max: ASK_WORDS_MAX }) };
  const check = (at: Asked): ApprovalItem | Settlement => {
    const now = judge(store, bot, at, "once", opts);
    if (now.kind !== "approval") return now.kind === "refused" && now.why === "stale_view" ? { ...now, words: t("card.change.changed") } : now;
    if (now.revision === undefined || now.words === undefined) return { kind: "refused", why: "not_offered", words: t("card.notTaken") };
    return now;
  };
  let revised: { readonly revision: number; readonly words: string } | null = null;
  const outcome = await oneAtATime(store, bot, item, () => check(item), async () => {
    let run: ReviseRun;
    try {
      run = await store.actions.reviseApproval(item.request_id, words.words, item.revision, bot, item.ask_gen);
    } catch (e) {
      return { kind: "unknown", words: errText(e) };
    }
    if (!run.ok) {
      if (run.code === "unknown" || run.code === undefined) return { kind: "unknown", words: t("card.change.unknown") };
      const { item: now } = canonical(store, bot, item.id);
      if (!now) return elsewhere("gone", t("card.notAnswered"));
      if (now.resolved || now.expired) return closed(now);
      const said = CHANGE_REFUSED[run.code];
      if (said) return { kind: "refused", why: run.code === "changed" ? "stale_view" : "not_taken", words: t(said) };
      if (DECIDED.has(run.code)) return elsewhere("decided", t("card.answeredElsewhere"));
      if (ENDED.has(run.code)) return elsewhere("ended", t("card.notAnswered"));
      return { kind: "refused", why: "not_taken", words: t("card.notTaken") };
    }
    revised = { revision: run.revision, words: words.words };
    // Signal waiters to re-judge against the bumped revision rather than settling the previous words.
    return { kind: "refused", why: "stale_view", words: t("card.change.changed") };
  });
  if (revised !== null) return { kind: "revised", ...(revised as { readonly revision: number; readonly words: string }) };
  if (outcome.kind === "accepted") return { kind: "refused", why: "stale_view", words: t("card.change.changed") };
  return outcome;
}

/** Change on an approval card, then Save and send (item 237n). The ask's words become `raw` through the runtime's revise
 *  (`approval.revise`, approval-core's `reviseTransition`), from `item.revision`, the revision the person opened Change on; only once
 *  that is taken is the ask answered Allow once at the new revision, through the same request every button sends. So nothing is
 *  ever sent in the first words, and the answer settles exactly the words the person wrote.
 *
 *  It takes the same reservation as the card's buttons, so a double press, or Approve pressed elsewhere meanwhile, sends once. An
 *  ask that ended, was answered elsewhere or was changed by someone else since Change opened is refused before anything goes, with
 *  the words saying so; the card keeps the person's words in its box. After the revise the ask is judged again before the answer. A
 *  revise whose reply never came is unknown: nothing is answered on it, and the card is read again. */
export async function changeAndSettle(store: Store2, bot: string, item: Asked & { readonly revision: number }, raw: string, opts: SettleOptions = {}): Promise<Settlement> {
  const words = askWords(raw);
  if (!words.ok) return { kind: "refused", why: "not_taken", words: t(words.why === "empty" ? "card.change.empty" : "card.change.tooLong", { max: ASK_WORDS_MAX }) };
  // Change is a yes once in new words: an ask that does not offer one, or does not carry its words, cannot take it.
  const check = (at: Asked): ApprovalItem | Settlement => {
    const now = judge(store, bot, at, "once", opts);
    if (now.kind !== "approval") return now.kind === "refused" && now.why === "stale_view" ? { ...now, words: t("card.change.changed") } : now;
    if (now.revision === undefined || now.words === undefined) return { kind: "refused", why: "not_offered", words: t("card.notTaken") };
    return now;
  };
  const began = beginAnswer(store, item.shop?.id ?? canonical(store, bot, item.id).item?.shop?.id);
  const settled = await oneAtATime(store, bot, item, () => check(item), async () => {
    let run: ReviseRun;
    try {
      run = await store.actions.reviseApproval(item.request_id, words.words, item.revision, bot, item.ask_gen);
    } catch (e) {
      return { kind: "unknown", words: errText(e) };
    }
    if (!run.ok) {
      if (run.code === "unknown" || run.code === undefined) return { kind: "unknown", words: t("card.change.unknown") };
      const { item: now } = canonical(store, bot, item.id);
      if (!now) return elsewhere("gone", t("card.notAnswered"));
      if (now.resolved || now.expired) return closed(now);
      const said = CHANGE_REFUSED[run.code];
      if (said) return { kind: "refused", why: run.code === "changed" ? "stale_view" : "not_taken", words: t(said) };
      if (DECIDED.has(run.code)) return elsewhere("decided", t("card.answeredElsewhere"));
      if (ENDED.has(run.code)) return elsewhere("ended", t("card.notAnswered"));
      return { kind: "refused", why: "not_taken", words: t("card.notTaken") };
    }
    // Check again after the wait (CodeRabbit rule 4): the ask must still wait, at the revision the runtime just made, in the words
    // this press wrote. Anything else and nothing is answered; the change stands and the card shows the ask as it is now.
    const now = check({ ...item, revision: run.revision });
    if (now.kind !== "approval") return now;
    if (now.words !== words.words) return { kind: "refused", why: "stale_view", words: t("card.change.changed") };
    return send(store, bot, { ...item, revision: run.revision }, "once", undefined, {});
  });
  // item 362: Save and send is the person's yes in their own words, so it is an answer for "You answered N today", counted once for the ask
  if (settled.kind === "accepted") countAnswer(began, askKey(bot, item.request_id, item.ask_gen), opts.from);
  return settled;
}

// ---- Ask again: a new ask for one that timed out (item 237n) ----------------------------------

/** What an Ask again came to: the runtime has the member preparing a new ask under `requestId`, or it was refused with nothing asked,
 *  or no reply came and it is not known whether it was asked. */
export type AskAgainOutcome =
  | { readonly kind: "asked"; readonly requestId: string }
  | { readonly kind: "refused"; readonly words: string }
  | { readonly kind: "unknown"; readonly words: string };

const again = new WeakMap<object, Map<string, Promise<AskAgainOutcome>>>();

/** Ask again on a card that timed out: the runtime has its member prepare the ask again as a new one, with a new id, and the old
 *  ask stays timed out; it is never reopened. Offered only on an ask that timed out and whose runtime said it can (`askAgain`). Two
 *  presses at once make one request (the second hears the first's outcome), and the runtime gives the same new ask for a second
 *  request about the same old one, so a retry after an unknown outcome never asks twice. */
export async function askAgainOutcome(store: Store2, bot: string, item: Pick<ApprovalItem, "id" | "request_id" | "ask_gen">): Promise<AskAgainOutcome> {
  let book = again.get(store.actions);
  if (!book) again.set(store.actions, (book = new Map()));
  const key = askKey(bot, item.request_id, item.ask_gen);
  const waiting = book.get(key);
  if (waiting) return waiting;
  const { item: now } = canonical(store, bot, item.id);
  if (!now || now.expired !== "timeout" || !now.askAgain) return { kind: "refused", words: t("card.again.notOffered") };
  const run = (async (): Promise<AskAgainOutcome> => {
    try {
      const r = await store.actions.askAgain(item.request_id, bot);
      if (r.ok) return { kind: "asked", requestId: r.requestId };
      if (r.code === "unknown" || r.code === undefined) return { kind: "unknown", words: t("card.again.unknown") };
      return { kind: "refused", words: t(r.code === "busy" ? "card.again.busy" : "card.again.refused") };
    } catch (e) {
      return { kind: "unknown", words: errText(e) };
    }
  })();
  book.set(key, run);
  try {
    return await run;
  } finally {
    book.delete(key);
  }
}

/** What `settleApprovalOutcome` came to as the one line every caller before it read: null once the runtime took this caller's choice,
 *  otherwise why not, in words. Someone else's settlement is words too, since it is not this caller's. */
export async function settleApproval(
  store: Pick<Store, "getState" | "actions">,
  bot: string,
  item: Asked,
  choice: ApprovalChoice,
  by?: string,
  opts?: SettleOptions,
): Promise<string | null> {
  const settled = await settleApprovalOutcome(store, bot, item, choice, by, opts);
  return settled.kind === "accepted" ? null : settled.words;
}

/** Passes approval `item` of chat `bot` on to its shop's owner with `note`, through the store's passOnApproval (a helper's
 *  Ask button). It decides nothing. Null once the runtime took it, otherwise why not. */
export async function passOn(
  store: Pick<Store, "getState" | "actions">,
  bot: string,
  item: Pick<ApprovalItem, "id" | "request_id" | "ask_gen">,
  note: string,
): Promise<string | null> {
  await store.actions.passOnApproval(item.request_id, note, bot);
  const st = store.getState();
  const it = st.chats[bot]?.items.find((i) => i.id === item.id);
  const done = it?.kind === "approval" ? !!it.passedOn : true;
  return done ? null : st.lastError || t("card.notTaken");
}

// ---- a question, answered once ----------------------------------------------------------------

/** What answering a question came to, said as an approval's is: the runtime took this caller's answer, someone else answered it or it
 *  ended, nothing was taken, or it may have been taken. */
export type QuestionSettlement = { readonly kind: "accepted" } | Exclude<Settlement, { readonly kind: "accepted" }>;

const questionOf = (store: Store2, bot: string, id: string): { item: ClarifyItem | null; items: AppState["chats"][string]["items"] } => {
  const items = store.getState().chats[bot]?.items ?? [];
  return { item: items.find((i): i is ClarifyItem => i.kind === "clarify" && i.id === id) ?? null, items };
};

/** What a question that is no longer open reads as, in the words its closed card says. */
function closedQuestion(item: ClarifyItem): QuestionSettlement {
  if (item.answer !== undefined) return elsewhere("decided", t("card.answeredWith", { answer: item.answer }));
  if (item.expired) return elsewhere(item.expired === "resolved" ? "decided" : "ended", t(EXPIRED_LABEL[item.expired]));
  return elsewhere("ended", t("card.notAnswered"));
}

/** Everything checked before a question's answer is sent, from the store's own item: the approval's checks that a question has. */
function judgeQuestion(store: Store2, bot: string, item: Pick<ClarifyItem, "id">, opts: QuestionOptions): ClarifyItem | QuestionSettlement {
  const { item: now, items } = questionOf(store, bot, item.id);
  if (!now) return elsewhere("gone", t("card.notAnswered"));
  if (now.answer !== undefined || now.expired || !askOpen(items, now)) return closedQuestion(now);
  // Only a question the window draws as interactive controls (single-pick, multi-pick, and bounded interviews: item 265b) is its to answer;
  // an over-limit question, or one whose ids the protocol cannot carry, stays words-only there, so main's card stays the way to answer it.
  // `windowQuestionParts` is the window's own test of that, so the two never disagree.
  if ((opts.from === "card" || opts.from === "notification") && askDisplay(bot) === "elsewhere" && windowQuestionParts(now) !== null) return { kind: "refused", why: "held_elsewhere", words: t("card.heldElsewhere") };
  if (opts.shop !== undefined && store.getState().shops?.current !== opts.shop) return { kind: "refused", why: "stale_shop", words: t("card.notTaken") };
  if (opts.seen && opts.seen(now) !== null) return { kind: "refused", why: "stale_view", words: t("rt.ask.changed") };
  return now;
}

/** The options a question's settlement takes: the approval's, with `seen` reading the question. */
export type QuestionOptions = Omit<SettleOptions, "seen"> & { readonly seen?: (canonical: ClarifyItem) => string | null };

async function sendQuestion(store: Store2, bot: string, item: Pick<ClarifyItem, "id" | "request_id" | "ask_gen">, answer: string | ClarifyAnswers, opts: QuestionOptions): Promise<QuestionSettlement> {
  if (opts.beforeSend) {
    try {
      await opts.beforeSend();
      const again = judgeQuestion(store, bot, item, opts);
      if (again.kind !== "clarify") return again;
    } catch {
      return { kind: "refused", why: "not_taken", words: t("card.notTaken") };
    }
  }
  try {
    await (item.ask_gen === undefined ? store.actions.respondClarify(item.request_id, answer, bot) : store.actions.respondClarify(item.request_id, answer, bot, item.ask_gen));
  } catch (e) {
    return { kind: "unknown", words: errText(e) };
  }
  // The store marks the question answered only once the runtime took it, and says why not otherwise (createStore.ts respondClarify).
  const { item: now } = questionOf(store, bot, item.id);
  if (now && now.answer !== undefined) return { kind: "accepted" };
  const said = store.getState().lastError;
  if (!now) return elsewhere("gone", said || t("card.notAnswered"));
  if (now.expired) return closedQuestion(now);
  return { kind: "refused", why: "not_taken", words: said || t("card.notTaken") };
}

/** Answers question `item` of chat `bot` through the store's respondClarify, exactly as its card does, once (item 265). The same book
 *  as an approval's keeps two surfaces that answer at once from both sending: the second waits for the first and hears what became
 *  of the question. A question has no approval-core rule to go through: the runtime takes its answer once and says so. */
export async function settleQuestionOutcome(
  store: Store2,
  bot: string,
  item: Pick<ClarifyItem, "id" | "request_id" | "ask_gen">,
  answer: string | ClarifyAnswers,
  opts: QuestionOptions = {},
): Promise<QuestionSettlement> {
  const book = bookOf(store);
  // its own shape, so a question and an approval that shared a request id would never share a reservation
  const key = JSON.stringify([bot, item.request_id, "question", item.ask_gen ?? null]);
  const began = beginAnswer(store);
  for (let waiting = book.get(key); waiting; waiting = book.get(key)) {
    const first = await waiting;
    if (first.kind === "accepted") {
      const now = questionOf(store, bot, item.id).item;
      return now ? closedQuestion(now) : elsewhere("decided", t("card.notAnswered"));
    }
    if (first.kind === "elsewhere" || first.kind === "unknown") return first;
  }
  // No await since the book was read: what is judged here is what is reserved.
  const judged = judgeQuestion(store, bot, item, opts);
  if (judged.kind !== "clarify") return judged;
  let done!: (settled: Settlement) => void;
  book.set(key, new Promise<Settlement>((resolve) => (done = resolve)));
  let settled: QuestionSettlement;
  try {
    settled = await sendQuestion(store, bot, item, answer, opts);
  } catch (e) {
    settled = { kind: "unknown", words: errText(e) };
  } finally {
    book.delete(key);
  }
  // the book holds Settlements; a question's acceptance carries no approval choice, and the waiters above read only its kind
  done(settled.kind === "accepted" ? { kind: "accepted", choice: "once" } : settled);
  // item 362: counted for "You answered N today" like an approval's answer, under the question's own key (the book's)
  if (settled.kind === "accepted") countAnswer(began, key, opts.from);
  return settled;
}

/** `settleQuestionOutcome` as the one line a card reads: null once this caller's answer was taken, otherwise why not. */
export async function settleQuestion(store: Store2, bot: string, item: Pick<ClarifyItem, "id" | "request_id" | "ask_gen">, answer: string | ClarifyAnswers, opts?: QuestionOptions): Promise<string | null> {
  const settled = await settleQuestionOutcome(store, bot, item, answer, opts);
  return settled.kind === "accepted" ? null : settled.words;
}
