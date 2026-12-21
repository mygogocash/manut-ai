import type { ApprovalItem, ChatItem } from "../state/types";
import { approvalWords, askParts, askRow, clarifyWords, plainCard, questionRow, type AskStamper, type CardReading } from "./askRows";
import { byteLength, carriesId, decodeSnapshot, LIMITS, type Result, type Side, type Snapshot, type SnapshotIdentity, type ViewItem } from "./protocol";
import { maskSecrets } from "../lib/secrets";
import { clip, wellFormed, wordRow } from "./laneWords";
import { clarificationAnswer, OWN_WORDS, questionAnswer, questionInterviewAnswers, questionMultiAnswer, questionParts, windowQuestionParts, type AskParts } from "./questionParts";

// The words and rows of an ask are built in `askRows.ts`, which the second window's own fold of the core draws with too (item 221c).
export { clarificationAnswer, OWN_WORDS, questionAnswer, questionInterviewAnswers, questionMultiAnswer, questionParts, windowQuestionParts, askParts, plainCard, type AskParts, type AskStamper, type CardReading };

/** What main reads of one lane to publish it: words and nothing that does anything. */
export interface LanePresentation {
  readonly title: string;
  readonly draft: string;
  /** The shop the app shows now. An ask that names another shop is not part of this lane's view. */
  readonly shop: string | null;
  readonly items: readonly ChatItem[];
  /** The core's number of the turn the lane runs now (item 221f), which the window's Stop names; absent when none runs or the lane's
   *  runtime numbers none. */
  readonly turn?: number;
}

// The snapshot's framing (its keys, braces and the offset's digits) is a few hundred bytes. The rows get what the cap leaves.
const FRAMING = 512;

/** Whether main's draft holds words its copy in a view hides: a key, which the view shows as the mask. The copy is for reading, never for
 *  writing back (item 163o): where this is true, words that still carry the mask must never replace the draft, or the key would be
 *  replaced by its mask, and a send of them would send the mask. */
export const draftHidden = (draft: string): boolean => maskSecrets(draft) !== draft;

/** Everything that makes up what the person sees of an ask and may answer: its identity, its words, its choices, the rule it would keep
 *  and the shop, and what an answer to it settles though the card does not draw it (item 265b): the generation the core gave the ask, an
 *  approval's revision (item 237n) and an interview's own question ids, which the window's positional ids stand for. An ask opened again
 *  under its request id is a new ask in the same words, and so is one revised to the same words, so each is a new presentation too. A
 *  change of any of it is a new presentation, and a receipt for the old one opens nothing (askReceipts.ts), so a press on the old ask,
 *  or a retry of one, never settles the new. */
export function askPrint(
  item: Pick<ApprovalItem, "id" | "request_id" | "ask_gen"> & { readonly revision?: number; readonly questions?: readonly { readonly qid: string }[] },
  parts: AskParts,
  shop: string | null,
): string {
  return JSON.stringify([
    item.id,
    item.request_id,
    item.ask_gen ?? null,
    item.revision ?? null,
    parts.title,
    parts.exactAction,
    parts.options,
    parts.rule ?? null,
    parts.multi ?? false,
    parts.questions ?? null,
    item.questions?.map((q) => q.qid) ?? null,
    shop,
  ]);
}

type Row = { readonly view: ViewItem; readonly size: number };
type Built = Row | "ask_too_large" | null;
// A message's words depend only on the row, which the reducer replaces rather than changes, and on the shop it is read for. Keeping them
// by the row spares masking a hundred unchanged rows each time one answer grows by a line. An ask is not kept: its words come in the
// person's language, which can change under it, and a lane holds few of them.
const built = new WeakMap<ChatItem, { shop: string | null; row: Built }>();

function rowOf(item: ChatItem, shop: string | null, ctx: Ctx): Built {
  if (item.kind === "approval" || item.kind === "clarify") return build(item, shop, ctx);
  const kept = built.get(item);
  if (kept && kept.shop === shop) return kept.row;
  const row = build(item, shop, ctx);
  built.set(item, { shop, row });
  return row;
}

type Ctx = { readonly items: readonly ChatItem[]; readonly asks?: AskStamper };

/** An ask's row, with its bytes in the snapshot and the comma that follows it. */
const asRow = (view: ViewItem | null): Row | null => view && { view, size: byteLength(JSON.stringify(view)) + 1 };

function build(item: ChatItem, shop: string | null, ctx: Ctx): Built {
  let words: string;
  switch (item.kind) {
    // a message, a note or a turn's words: the same row the second window builds from its own fold (`laneWords.ts`, item 221b)
    case "user": case "assistant": case "system": case "activity": {
      const view = wordRow(item);
      return view && { view, size: byteLength(JSON.stringify(view)) + 1 };
    }
    case "approval":
      // another shop's ask is no part of this view
      if (item.shop && item.shop.id !== shop) return null;
      words = approvalWords(item);
      break;
    case "clarify": words = clarifyWords(item); break;
    default: return null;
  }
  // an id the protocol cannot carry (empty, over its cap, or with a lone surrogate) is a row nothing could address, and would refuse the
  // whole view it was in
  if (!carriesId(item.id)) return null;
  // an ask is shown as its card shows it (above), never masked a second time
  const text = wellFormed(words);
  if (!text) return null;
  // An ask is read whole before it is answered: one over the cap is refused, never cut to fit.
  if (byteLength(text) > LIMITS.textBytes) return "ask_too_large";
  const card = asRow(item.kind === "approval" ? askRow(item, shop, ctx.items, ctx.asks) : questionRow(item, shop, ctx.items, ctx.asks));
  if (card) return card;
  const view: ViewItem = { kind: "text", itemId: item.id, text };
  // its bytes in the snapshot, with the comma that follows it, counted once for as long as the row is kept
  return { view, size: byteLength(JSON.stringify(view)) + 1 };
}

const shownKinds = new Set<ChatItem["kind"]>(["user", "assistant", "system", "activity", "approval", "clarify"]);

/** The newest rows of a lane that fit one snapshot, as read-only text. Explicit fields, built one at a time, so a closure, a tool's
 *  payload, a credential or another chat's row cannot ride along by being on the object. An ask over the cap refuses the whole view,
 *  and nothing is cut to fit but a row that is not an ask. */
export function projectLane(identity: SnapshotIdentity, lane: LanePresentation, asks?: AskStamper, side?: Side): Result<Snapshot> {
  // The pane beside the lane (item 163h) takes its room out of the snapshot before the rows do, and is the first to go: a page the wire
  // cannot take is left out, and the conversation and its asks are published without it, since an ask must never wait on a pane.
  if (side) {
    const withSide = projectWith(identity, lane, asks, side);
    if (withSide.ok) return withSide;
  }
  return projectWith(identity, lane, asks, undefined);
}

function projectWith(identity: SnapshotIdentity, lane: LanePresentation, asks: AskStamper | undefined, side: Side | undefined): Result<Snapshot> {
  if (identity.target.kind !== "lane") return { ok: false, reason: "wrong_target" };
  const title = clip(maskSecrets(wellFormed(lane.title)), LIMITS.labelBytes);
  const draft = clip(maskSecrets(wellFormed(lane.draft)), LIMITS.draftBytes);
  let room = LIMITS.snapshotBytes - FRAMING - byteLength(JSON.stringify([identity, title, draft])) - (side ? byteLength(JSON.stringify(side)) + 16 : 0);
  const page: ViewItem[] = [];
  const ids = new Set<string>();
  const ctx: Ctx = { items: lane.items, ...(asks ? { asks } : {}) };
  let i = lane.items.length - 1;
  for (; i >= 0 && page.length < LIMITS.items; i--) {
    const item = lane.items[i];
    // two rows with one id would refuse the view: the newer wins
    if (ids.has(item.id)) continue;
    const row = rowOf(item, lane.shop, ctx);
    if (!row) continue;
    if (row === "ask_too_large") return { ok: false, reason: "too_large" };
    // a page is the newest unbroken run: a row that does not fit ends it, and older ones are not fetched past it
    if (row.size > room) break;
    room -= row.size;
    ids.add(item.id);
    page.push(row.view);
  }
  page.reverse();
  // the rows older than the page that the view could have shown: Show older is a later item's, but the page says they exist
  let omitted = 0;
  for (let j = 0; j <= i; j++) if (shownKinds.has(lane.items[j].kind) && !ids.has(lane.items[j].id)) omitted++;
  return decodeSnapshot({ kind: "snapshot", identity, view: { kind: "lane", title, draft, offset: omitted, hasMore: omitted > 0, items: page, ...(side ? { side } : {}), ...(lane.turn !== undefined ? { turn: lane.turn } : {}) } });
}
