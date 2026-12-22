import { buttonId, type QuestionOptions, type QuestionSettlement, type Settlement, type SettleOptions } from "../chat/cards/respond";
import type { ApprovalChoice, ClarifyAnswers } from "../lib/protocol";
import type { ApprovalItem, ClarifyItem } from "../state/types";
import { AskReceipts } from "./askReceipts";
import type { Delivery, WindowBridge } from "./bridge";
import { carriesMask } from "./laneActions";
import { askParts, askPrint, clarificationAnswer, draftHidden, plainCard, projectLane, windowQuestionParts, type AskStamper, type CardReading, type LanePresentation } from "./laneProjection";
import type { PaneOwner } from "./paneOwner";
import { decodeIntent, decodeReceipt, generationRefusal, sameTarget, startRefusal, type Generation, type Intent, type LaneTarget, type Receipt, type Refusal, type Result, type Snapshot, type SnapshotIdentity } from "./protocol";

/** What main lends the view of one lane. Every method takes the lane it is for: none falls back to the chat in view or to the
 *  selected bot, which is what the code that serves the main window does. */
/** Always allow in this project, answered from the window (item 265): the rule the card showed it would keep, as it was published. The
 *  ask is settled as Allow once, and the rule is kept only once the runtime took that and only while it is still the card's. */
export interface Keep {
  readonly rule: string;
}

export interface LaneAccess {
  /** Names the runtime and shop the lane is read under; a change of it ends this binding's right to publish or act. */
  scope(): string;
  /** False while the shop part of `scope` is not known yet, because the shops list has not loaded: a carried lane is not back before
   *  then, and its scope must not be compared with the one the window was moved under. Absent means always known. */
  scopeKnown?(): boolean;
  read(target: LaneTarget): LanePresentation | null;
  subscribe(wake: () => void): () => void;
  draft(target: LaneTarget, text: string): void;
  /** False when the existing send path says nothing was sent. It marks the message "Not sent" where it made one, which is all the main
   *  window's own box goes by, and it is no effect to carry on from: the same words may be sent again. A throw means it may have been
   *  attempted and its end is not known. (163d held a false answer as unknown too; that held the shell's one slot for ever after a send
   *  to a lane whose agent had gone, and a window that cannot be answered cannot even ask to be given back: item 163g.) */
  send(target: LaneTarget, text: string): Promise<boolean>;
  /** False when there was nothing to stop, so nothing was attempted; a throw means it was attempted and its end is not known.
   *  `turn`: the core's number of the turn the window was shown running (item 221f), which alone is stopped; none for a lane whose
   *  runtime numbers no turns. */
  interrupt(target: LaneTarget, turn?: number): Promise<boolean>;
  // What answering an ask from the window needs (163e). A lane whose access gives none of the three answers no ask: every answer is
  // refused with no effect, as in 163d.
  /** The approval `itemId` as the lane's chat holds it right now, with the shop the app shows and whether it is still open to answer.
   *  Never the window's copy of it. Null when the lane or the row is gone. */
  ask?(target: LaneTarget, itemId: string): { readonly item: ApprovalItem; readonly shop: string | null; readonly open: boolean } | null;
  /** Settles `item` of the lane with `choice` through the settlement entry every surface uses (chat/cards/respond.ts), as a press from
   *  the lane's window. It decides nothing itself, and `how` is what that entry checks before it sends anything. */
  settle?(target: LaneTarget, item: ApprovalItem, choice: ApprovalChoice, how: Pick<SettleOptions, "shop" | "seen" | "beforeSend" | "afterWindowReconcile">, keep?: Keep): Promise<Settlement>;
  /** What main's card reads of the lane's approval now: its buttons, Kit's words and the rule Always allow would keep (item 265). The
   *  plain card's buttons when absent. */
  card?(target: LaneTarget, item: ApprovalItem): CardReading;
  /** The question `itemId` as the lane's chat holds it right now, as `ask` does for an approval (item 265). */
  question?(target: LaneTarget, itemId: string): { readonly item: ClarifyItem; readonly shop: string | null; readonly open: boolean } | null;
  /** Answers question `item` of the lane through the question's one settlement (chat/cards/respond.ts), as a press from the lane's window. */
  answer?(target: LaneTarget, item: ClarifyItem, answer: string | ClarifyAnswers, how: Pick<QuestionOptions, "shop" | "seen" | "beforeSend">): Promise<QuestionSettlement>;
  /** Takes the live buttons of the lane's asks away from the main window, until the returned function gives them back. */
  hold?(target: LaneTarget): () => void;
  /** The window asked to give the lane back to main (item 163g). It only asks the display's state machine to do so and returns at once,
   *  so the operation that carried the request ends before the return begins and does not wait for itself. A lane with no such
   *  access refuses the request with no effect. */
  requestReturn?(target: LaneTarget): void;
  /** The pane beside the lane, for this lane (item 163h): what it shows and what the window may ask of it. Made once for a binding, and
   *  told to stop with it. A lane with no such access has no pane: its window shows the conversation alone, and every request for a pane
   *  or a file is refused with no effect. */
  pane?(target: LaneTarget): PaneOwner | null;
}

/** A change of the lane's own words reaches the shell at most this often. A streaming answer changes them many times a second,
 *  and each publish is a projection and a command. A hint, the timer and a secondary's action are never held back by it. */
export const PUBLISH_MS = 100;
/** The lane is read again this often whatever was heard, so a change nobody announced still reaches the view. */
export const POLL_MS = 1000;
/** How long an answer whose reply never came is held as unknown, with the ask still waiting, before main takes it as not taken. Until
 *  then the ask is read again on every pass, and an ask the store now shows settled or ended ends it at once. */
export const RECONCILE_MS = 15_000;
/** Finished receipts kept for the view to read. Older ones are released to the shell, which keeps its high-water mark, so the
 *  replay of a released id is refused as unknown and never runs again. */
export const KEEP_RECEIPTS = 4;
/** How many times a binding that is ending tells the shell the outcome main holds, a poll apart, before it gives up (item 163o, as train 18
 *  did for a terminal's end in `terminalBinding.ts`). The shell keeps its one active slot until it hears the outcome, and no later window
 *  can be made while it does: a binding that is going has no next pass to try again, so one failed telling would hold the slot until the
 *  app restarted. A shell that takes none of them keeps its slot, as before. */
export const END_TELLS = 3;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const same = (a: LanePresentation, b: LanePresentation) => a.items === b.items && a.title === b.title && a.draft === b.draft && a.shop === b.shop;

/** Publishes one lane to its secondary and carries out what the secondary asks of that lane, through `access`. Only a native
 *  assignment is bound, once the later window factory has registered it: no window is made here. The binding never decides an ask,
 *  and no sequence number is ever taken from the shell: a new owner epoch, not this binding, is what restarts them (163m). */
export async function bindLaneOwner(assigned: Generation, bridge: WindowBridge, access: LaneAccess) {
  if (assigned.target.kind !== "lane") throw new Error("lane_required");
  const target = assigned.target;
  const scope = access.scope();
  let stopped = false;
  let current: Snapshot | null = null;
  // The highest sequence main has offered the shell, taken or not (item 163m, 163d's left item). The next snapshot goes above it: a
  // publish the shell took whose answer was lost leaves main not knowing the shell holds it, and offering that sequence again would be
  // refused as stale for good, so the window would never be shown newer words. A gap is safe: the window takes a newer snapshot whole,
  // and an intent made against one main does not know it published is refused before any effect (`sequence_gap`).
  let offered = 0;
  // what the shell holds was projected from this, so a wake with the same words in it projects nothing
  let last: LanePresentation | null = null;
  let body = "";
  let busy: Promise<void> | null = null;
  let dirty = false;
  // The pane beside the lane, and the revision of it that the shell holds: a wake with the same words and the same pane projects nothing.
  // A pane that cannot be made is no pane: the conversation and its asks are published without it, and the lane still opens.
  const pane = (() => {
    try {
      return access.pane?.(target) ?? null;
    } catch {
      return null;
    }
  })();
  let shownPane = -1;
  // What main's card read for each approval when the page was last published: Kit's dial or rule can change without the lane's items,
  // the pending asks or the pane changing, and the window's buttons must follow it.
  let shownCards = "";
  // Set when the display is being given back (quiesce): no further request is taken from the shell and no further words go out.
  let closing = false;
  // The receipt of the operation main ran last, until the shell has it. An unknown one is told once and then kept: the shell holds
  // its one active slot until main settles it, and main does not guess an outcome.
  let completion: Receipt | null = null;
  let told = false;
  // The operation main is carrying out now, from the moment the shell handed it over until its outcome is in hand, and whether the display
  // gave it up (`abandon`, item 163m): one given up is the shell's as unknown, and what it comes to later is told to nobody. `abandoned` is
  // set only once the shell took that unknown (item 163n, the lead's review of 163m): while no telling has succeeded the shell still holds
  // the operation as started, and its late outcome is the one thing left that can free the slot, so it must still be told.
  let running: Delivery | null = null;
  // settles when the operation main is carrying out ends, whatever it comes to: what a switch of shop waits for (display.ts `lingering`)
  let runningEnd: Promise<void> | null = null;
  let abandoned = false;
  let abandoning = false;
  // Settles once the first words are out, or the first pass ended without them. The bind waits for this and not for the whole first pass:
  // that pass can go on to carry out a request the window made after the first snapshot, and a slow effect must never make a window that
  // is already showing the lane look as if it had not come up (CodeRabbit, PR 428).
  let firstOut!: () => void;
  const firstWords = new Promise<void>((resolve) => (firstOut = resolve));
  const finished: number[] = [];
  let releaseThrough: number | null = null;
  let soon: ReturnType<typeof setTimeout> | undefined;
  // Render receipts (163e): main's record that it published this ask, in these words and choices, under this scope. An answer from the
  // window must bring the one published last for that ask, and what the ask shows now must still be what it showed then.
  const receipts = new AskReceipts();
  // The asks the window answered whose answer is on its way: published as pending before it goes, so no view shows buttons for it.
  const pending = new Set<string>();
  let showing = "";
  // The answer whose reply never came, held as unknown until main reads the request again (see reconcile).
  let lost: { itemId: string; requestId: string; question: boolean; at: number } | null = null;
  // Single-use marker set only after `reconcile()` held a lost approval for `RECONCILE_MS` and verified it still waits.
  let reconciledLostKey: string | null = null;
  const keyOf = (item: Pick<ApprovalItem, "id" | "request_id">) => JSON.stringify([item.id, item.request_id]);
  // main's card's reading of an approval, read again each time: the window's buttons are the card's (item 265)
  const cardOf = (item: ApprovalItem): CardReading | undefined => access.card?.(target, item);
  const stamper: AskStamper = {
    live: (item, parts, shop) => receipts.stamp(keyOf(item), JSON.stringify([askPrint(item, parts, shop), access.scope()]), shop),
    settled: (item) => receipts.settled(keyOf(item)),
    pending: (item) => pending.has(keyOf(item)),
    questions: !!access.answer,
    approvals: !!access.settle,
    ...(access.card ? { card: (item: ApprovalItem) => access.card!(target, item) } : {}),
  };
  /** What the person sees of an ask now and may answer, under the scope it is read in; null for an ask not shown as a card. */
  const printOf = (item: ApprovalItem | ClarifyItem, shop: string | null): string | null => {
    const parts = item.kind === "approval" ? askParts(item, cardOf(item)) : windowQuestionParts(item);
    return parts && JSON.stringify([askPrint(item, parts, shop), access.scope()]);
  };

  async function publish(): Promise<Result<void>> {
    if (access.scope() !== scope) return { ok: false, reason: "stale_scope" };
    const lane = access.read(target);
    if (!lane) return { ok: false, reason: "not_available" };
    const asking = [...pending].sort().join("\n");
    // Read before the page is, so a change made while it is read is seen by the next one.
    const paneRevision = pane?.revision() ?? 0;
    const cards = access.card ? JSON.stringify(lane.items.flatMap((i) => (i.kind === "approval" ? [[i.id, cardOf(i) ?? null]] : []))) : "";
    if (last && current && same(last, lane) && asking === showing && paneRevision === shownPane && cards === shownCards) return { ok: true, value: undefined };
    // A pane that fails to say what it shows leaves the conversation as it was: an ask never waits on a pane.
    let side: ReturnType<PaneOwner["side"]>;
    try {
      side = pane?.side();
    } catch {
      side = undefined;
    }
    // Receipts are issued for this snapshot and kept only once the shell has it, so what a window can answer to is what it was given.
    receipts.begin();
    const sequence = Math.max(offered, current?.identity.sequence ?? 0) + 1;
    const projected = projectLane({ ...assigned, sequence }, lane, access.settle || access.answer ? stamper : undefined, side);
    if (!projected.ok) {
      receipts.rollback();
      return projected;
    }
    const next = JSON.stringify(projected.value.view);
    if (next !== body) {
      // counted before the answer: the shell may hold it whatever answer comes back
      offered = sequence;
      const result = await bridge.publish(projected.value);
      if (!result.ok) {
        receipts.rollback();
        return result;
      }
      receipts.commit();
      current = projected.value;
      body = next;
      await bridge.hint("secondary");
    } else {
      receipts.commit();
    }
    last = lane;
    showing = asking;
    shownPane = paneRevision;
    shownCards = cards;
    return { ok: true, value: undefined };
  }

  /** Everything that is checked before an effect. It only reads, so what it refuses is exact: nothing ran. */
  function check(delivery: Delivery, identity: SnapshotIdentity | undefined): Intent | Refusal {
    const decoded = decodeIntent(delivery.intent);
    const started = decodeReceipt(delivery.receipt);
    if (!identity) return "not_available";
    if (!decoded.ok || !started.ok) return "malformed";
    const intent = decoded.value;
    if (delivery.sender !== "secondary" || !sameTarget(delivery.target, target)) return "wrong_target";
    // The generation, the sequence the person saw and the start deadline are checked again here: the shell checked them when it
    // queued the intent, and time and the lane have moved on since.
    const reason = generationRefusal(intent.seen, assigned) ?? startRefusal(intent, identity, Date.now());
    if (reason) return reason;
    if (started.value.operationId !== intent.operationId || started.value.state !== "pending" || started.value.reason !== "started" || generationRefusal(started.value.identity, assigned)) return "malformed";
    // The lane and its scope are read again right before the effect, with no selected-chat fallback.
    if (access.scope() !== scope) return "stale_scope";
    const now = access.read(target);
    if (!now) return "not_available";
    // The view's copy of a draft is for reading (item 163o): where main's own draft holds a key, the view shows the mask in its place, and
    // words that still carry the mask must never replace the draft or be sent, or the mask would take the key's place. The window does not
    // make them (its box is locked then); this holds the rule where the draft is written, whatever page asks.
    if ((intent.action.kind === "draft" || intent.action.kind === "send") && carriesMask(intent.action.text) && draftHidden(now.draft)) return "not_available";
    return intent;
  }

  async function execute(delivery: Delivery): Promise<Receipt> {
    const identity = current?.identity;
    const base = { kind: "receipt" as const, operationId: delivery.intent.operationId };
    const refused = (reason: Refusal): Receipt => ({ ...base, identity: identity ?? delivery.receipt.identity, state: "refused", reason });
    let checked: Intent | Refusal;
    try {
      checked = check(delivery, identity);
    } catch {
      // a read that threw ran nothing, and the shell must still be told, or its one active slot would be held for good
      return refused("not_available");
    }
    if (typeof checked === "string") return refused(checked);
    const intent = checked;
    const unsure: Receipt = { ...base, identity: identity!, state: "unknown", reason: "outcome_unknown" };
    /** The receipt an answer's settlement ends the operation with, or null when it was taken. An approval's and a question's read alike. */
    const afterAnswer = (outcome: Settlement | QuestionSettlement, ref: { readonly itemId: string; readonly requestId: string }, question: boolean): Receipt | null => {
      switch (outcome.kind) {
        case "accepted":
          return null;
        case "unknown":
          // never read as taken and never as lost, and never sent again: held until the request is read again
          reconciledLostKey = null;
          lost = { itemId: ref.itemId, requestId: ref.requestId, question, at: Date.now() };
          return unsure;
        // someone else settled it, or it ended: this answer did nothing, and the ask's own row in the view says what became of it
        case "elsewhere":
          return refused("not_available");
        case "refused":
          return refused(outcome.why === "stale_shop" ? "stale_scope" : outcome.why === "stale_view" ? "stale_sequence" : "not_available");
      }
    };
    try {
      switch (intent.action.kind) {
        case "draft":
          access.draft(target, intent.action.text);
          break;
        case "send":
          // nothing was sent: refused with no effect, and the shell's slot is free for the next request
          if (!(await access.send(target, intent.action.text))) return refused("not_available");
          break;
        case "interrupt":
          // the turn the window named, checked right before the stop (item 221f): one that ended stops nothing, and is refused
          if (!(await access.interrupt(target, intent.action.turn))) return refused("not_available");
          break;
        // An answer to an ask goes through its render receipt and the one settlement entry (163e), with every button main's card shows (item
        // 265); a question's, below, through the question's. A return is 163g's, below, and the pane's reads and a file's edit, save, load from
        // disk, close and discard are 163h's and 163o's. Anything else is refused here with no effect.
        case "approval-response": {
          const ref = intent.action;
          const found = access.settle ? access.ask?.(target, ref.itemId) : null;
          if (!access.settle || !found || found.item.request_id !== ref.requestId) return refused("not_available");
          const key = keyOf(found.item);
          const live = receipts.verify(key, ref);
          // not the receipt main published last for this ask: an older presentation's, a replaced or settled ask's, or one it never gave
          if (!live) return refused("stale_sequence");
          // the choice is one of the buttons main's card shows for the ask now, by the name the window was given for it (item 265)
          const card = cardOf(found.item);
          const parts = askParts(found.item, card);
          const button = (card ?? plainCard(found.item)).buttons.find((b) => buttonId(b) === ref.choiceId);
          if (!parts || !button || !parts.options.some((o) => o.id === ref.choiceId)) return refused("not_available");
          // Always allow keeps the rule the card showed, which is part of what was published and so of the print checked below
          if (button.keep && !parts.rule) return refused("not_available");
          // judged by the settlement entry before it sends, and again right before: what the ask shows now is still what was shown
          const seen = (canon: ApprovalItem): string | null => {
            const now = access.ask?.(target, canon.id);
            const print = now && printOf(canon, now.shop);
            return print !== null && print === live.print && receipts.verify(key, ref) ? null : "revised";
          };
          const afterWindowReconcile = reconciledLostKey === key;
          if (afterWindowReconcile) reconciledLostKey = null;
          let outcome: Settlement;
          try {
            outcome = await access.settle(
              target,
              found.item,
              button.choice,
              {
                shop: live.shop,
                seen,
                ...(afterWindowReconcile ? { afterWindowReconcile: true } : {}),
                // published as pending before anything goes to the runtime
                beforeSend: async () => {
                  pending.add(key);
                  await publish();
                },
              },
              button.keep && parts.rule ? { rule: parts.rule } : undefined,
            );
          } finally {
            pending.delete(key);
          }
          const ended = afterAnswer(outcome, ref, false);
          if (ended) return ended;
          break;
        }
        // A question's answer (items 265 and 265b), by the same receipt and the question's one settlement: single-pick choices, multi-pick
        // choice ids, and interview per-question choice ids are all translated back to the agent's own words in main; free text is accepted
        // only when "other" is explicitly offered and selected.
        case "clarification-response": {
          const ref = intent.action;
          const found = access.answer ? access.question?.(target, ref.itemId) : null;
          if (!access.answer || !found || found.item.request_id !== ref.requestId) return refused("not_available");
          const key = keyOf(found.item);
          const live = receipts.verify(key, ref);
          if (!live) return refused("stale_sequence");
          const parts = windowQuestionParts(found.item);
          if (!parts) return refused("not_available");
          // Confirm every id named in the payload matches an option published in `parts` as well as main's canonical item.
          if ("answers" in ref) {
            if (!parts.questions) return refused("not_available");
            const byQ = new Map(parts.questions.map((q) => [q.id, q]));
            for (const entry of ref.answers) {
              const q = byQ.get(entry.questionId);
              if (!q || !entry.choiceIds.every((id) => q.options.some((o) => o.id === id))) return refused("not_available");
            }
          } else if ("choiceIds" in ref) {
            if (!parts.multi || !ref.choiceIds.every((id) => parts.options.some((o) => o.id === id))) return refused("not_available");
          } else {
            if (parts.multi || parts.questions || !parts.options.some((o) => o.id === ref.choiceId)) return refused("not_available");
          }
          const answer = clarificationAnswer(found.item, ref);
          if (answer === null) return refused("not_available");
          const seen = (canon: ClarifyItem): string | null => {
            const now = access.question?.(target, canon.id);
            const print = now && printOf(canon, now.shop);
            return print !== null && print === live.print && receipts.verify(key, ref) ? null : "revised";
          };
          let outcome: QuestionSettlement;
          try {
            outcome = await access.answer(target, found.item, answer, {
              shop: live.shop,
              seen,
              beforeSend: async () => {
                pending.add(key);
                await publish();
              },
            });
          } finally {
            pending.delete(key);
          }
          const ended = afterAnswer(outcome, ref, true);
          if (ended) return ended;
          break;
        }
        // The window's Return to main (item 163g): main takes the request and the display's state machine does the rest, after this
        // operation has ended. Accepted means main took it, which is all a window can know of it before its window is gone.
        case "return":
          if (!access.requestReturn) return refused("not_available");
          access.requestReturn(target);
          break;
        // The pane beside the lane (item 163h): a read moves what the window is shown, and a file's edit, save and load from disk are
        // carried out on the buffer main holds for it. Each is judged by the pane against the lane it was made for, and the verdict is the
        // receipt: refused is no effect, unknown is held as any outcome nobody can know.
        case "pane-read":
        case "file-edit":
        case "file-save":
        case "file-reload":
        case "file-close":
        case "file-discard": {
          const verdict = pane ? await pane.run(intent.action) : null;
          if (!verdict) return refused("not_available");
          if (verdict.kind === "refused") return refused(verdict.reason);
          if (verdict.kind === "unknown") return unsure;
          break;
        }
        default:
          return refused("not_available");
      }
      return { ...base, identity: identity!, state: "accepted", reason: "completed" };
    } catch {
      // The existing path may have started its effect before it failed. Never read that as cancelled, and never run it again.
      return unsure;
    }
  }

  /** Tells the shell the receipt main holds, as `tell` does, and while the display is ending (a return has begun, or the binding was let
   *  go) again, a poll apart, up to `END_TELLS` times: no later pass will do it then. While the binding lives one try is all a pass makes,
   *  since the next pass is a poll away. False when the shell took none of them. */
  async function tellNow(): Promise<boolean> {
    for (let tries = 1; ; tries++) {
      if (await tell()) return true;
      if (!(stopped || closing) || tries >= END_TELLS) return false;
      await pause(POLL_MS);
    }
  }

  /** Tells the shell the receipt main holds, once. False when it did not take it. */
  async function tell(): Promise<boolean> {
    if (!completion || told) return true;
    const result = await bridge.complete(completion);
    if (!result.ok) return false;
    told = true;
    await bridge.hint("secondary");
    if (completion.state !== "unknown") {
      finished.push(completion.operationId);
      completion = null;
      told = false;
      lost = null;
      if (finished.length > KEEP_RECEIPTS) releaseThrough = finished.shift()!;
    }
    return true;
  }

  /** Reads the request of an answer whose reply never came, again. While it still waits, the answer stays unknown and the shell's one
   *  active slot stays held: nothing is guessed, and nothing is sent again for it. Once the store shows the ask settled, ended or gone,
   *  or has shown it waiting for `RECONCILE_MS` since, the operation ends as one that took no effect of its own (the ask's row in the
   *  view says what became of it), which frees the slot. It is never ended as accepted: only the runtime's own word is that. */
  function reconcile(): Receipt | null {
    if (!lost || !completion || completion.state !== "unknown") return null;
    let over: boolean;
    try {
      const found = lost.question ? access.question?.(target, lost.itemId) : access.ask?.(target, lost.itemId);
      over = !found || found.item.request_id !== lost.requestId || !found.open;
    } catch {
      return null;
    }
    if (!over && Date.now() - lost.at < RECONCILE_MS) return null;
    reconciledLostKey = !over && !lost.question ? keyOf({ id: lost.itemId, request_id: lost.requestId }) : null;
    return { kind: "receipt", operationId: completion.operationId, identity: completion.identity, state: "refused", reason: "not_available" };
  }

  async function tick() {
    try {
      if (!(await tellNow())) return;
      const settled = reconcile();
      if (settled) {
        completion = settled;
        told = false;
        if (!(await tellNow())) return;
      }
      if (releaseThrough !== null && current) {
        const released = await bridge.forget(current.identity, releaseThrough);
        if (!released.ok) return;
        releaseThrough = null;
      }
      // The shell takes no request before there is a snapshot, so the first words go out first.
      if (!current) {
        const first = await publish();
        if (!first.ok || stopped) return;
      }
      firstOut();
      // A request is taken before any newer words are published. The shell judges it against the snapshot it holds, which is what the
      // person saw; publishing first would make every request made while an answer streams look stale. The shell hands out one
      // operation at a time, so nothing is asked of it while an unknown outcome is held.
      if (!completion && !stopped && !closing) {
        const next = await bridge.drain();
        if (next.ok && next.value && !stopped) {
          running = next.value;
          const work = execute(next.value);
          runningEnd = work.then(
            () => undefined,
            () => undefined,
          );
          const outcome = await work;
          running = null;
          runningEnd = null;
          // the display gave it up as unknown while it ran (item 163m): the shell already holds that, and has let it go
          if (abandoned) return;
          // Kept before anything else is awaited, and retried as a receipt only, never as another effect.
          completion = outcome;
          told = false;
          dirty = true;
          // An effect that ended after the binding was let go (the display gave up waiting for it, item 163g) still tells the shell how it
          // ended: the shell's one slot is held until main does, and no later window could be made. One telling that fails is not the end of
          // it (item 163o): it is made again a poll apart, `END_TELLS` times in all. Nothing is run again.
          if (stopped) await tellNow();
        }
      }
      if (!stopped && !closing) await publish();
    } catch {
      // Leave any receipt as it is: the next pass tells the shell again, and runs nothing again.
    }
  }

  function resync(): Promise<void> {
    if (stopped) return Promise.resolve();
    dirty = true;
    return (busy ??= (async () => {
      try {
        do {
          dirty = false;
          await tick();
        } while (dirty && !stopped);
      } finally {
        busy = null;
        firstOut();
      }
    })());
  }

  const wake = () => {
    void resync();
  };
  // the lane's own changes are the ones that can come many times a second
  const wakeSoon = () => {
    if (stopped || soon !== undefined) return;
    soon = setTimeout(() => {
      soon = undefined;
      wake();
    }, PUBLISH_MS);
  };
  // A listener that could not be installed costs only time: the timer reads all the same.
  // The lane's asks are the window's from here: main loses their buttons before the first live ask is published, so an ask never has
  // two sets, and gets them back only after this binding has stopped and its receipts open nothing.
  const release = access.hold?.(target);
  // What the binding has taken so far, kept where a bind that fails part of the way can reach it (item 163o): a listener or a subscription
  // left behind would go on publishing the lane, and on running what the shell hands over, for a window that was never given it.
  let unlisten: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;
  let unsubscribePane: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let letGone = false;
  /** Lets go of everything the binding took, at whatever point of making it this is called, and once. */
  const letGo = () => {
    stopped = true;
    if (letGone) return;
    letGone = true;
    unlisten?.();
    unsubscribe?.();
    unsubscribePane?.();
    pane?.stop();
    if (timer !== undefined) clearInterval(timer);
    if (soon !== undefined) clearTimeout(soon);
    receipts.clear();
    pending.clear();
    reconciledLostKey = null;
    release?.();
  };
  try {
    unlisten = await bridge.listen(wake).catch(() => () => {});
    unsubscribe = access.subscribe(wakeSoon);
    unsubscribePane = pane?.subscribe(wakeSoon);
    timer = setInterval(wake, POLL_MS);
    const firstPass = resync();
    await Promise.race([firstPass, firstWords]);
    return {
      resync,
      /** Takes no further request from the shell and publishes no more, ends the pass that is running (an effect already begun is
       *  carried to its end, once, and never cancelled) and tells the shell how the last operation ended, so that its one slot is
       *  free when the display is given back. Resolves when that has been done or tried (a telling that fails is made again, a poll
       *  apart, `END_TELLS` times in all); an outcome main could not know stays unknown. */
      async quiesce(): Promise<void> {
        closing = true;
        await resync();
      },
      /** The display waited for the operation main is carrying out and it has not ended (item 163m: a save or a send whose call never
       *  answers). It is completed with the shell as unknown (`owner_timeout`), which the display's give-back then lets go of, so the shell's
       *  one slot does not wait on it for ever and the next window can be made. The effect is not cancelled, what it comes to later is told
       *  to nobody, and it is never run again: an outcome nobody can know is never read as taken or as not taken. Told as an ending binding
       *  tells (`END_TELLS` tries, a poll apart). Nothing when no operation is running. When no telling is taken, nothing is given up: the
       *  operation's own outcome is told when it ends, as any other's is, and that frees the slot (item 163n). */
      async abandon(): Promise<void> {
        const op = running;
        if (!op || abandoned || abandoning) return;
        abandoning = true;
        try {
          // the identity the shell started it under, which a completion must not be older than
          const given: Receipt = { kind: "receipt", operationId: op.intent.operationId, identity: op.receipt.identity, state: "unknown", reason: "owner_timeout" };
          for (let tries = 1; tries <= END_TELLS; tries++) {
            // it ended while this was being told: its own outcome is told as any other's is
            if (running !== op) return;
            if ((await bridge.complete(given)).ok) {
              abandoned = true;
              return;
            }
            if (tries < END_TELLS) await pause(POLL_MS);
          }
        } finally {
          abandoning = false;
        }
      },
      /** The operation main is still carrying out for the window, settled when it ends; null when none runs (item 163n). */
      lingering: () => runningEnd,
      stop: letGo,
    };
  } catch (error) {
    letGo();
    throw error;
  }
}
