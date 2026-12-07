import { computerWords } from "../chat/cards/computerCard";
import { plainAsk } from "../chat/cards/plain";
import { ALLOW_LABEL, ANSWER_BUTTONS, buttonId, type CardButton } from "../chat/cards/respond";
import { computerAsk } from "../computer/computer";
import { finishedLine } from "../chat/activity/turnLine";
import { t } from "../i18n";
import { maskSecrets, revealHidden, showCommand } from "../lib/secrets";
import { answerSoFar } from "../state/activity";
import { askOpen } from "../state/selectors";
import type { ApprovalItem, ChatItem, ClarifyItem } from "../state/types";
import type { Stamp } from "./askReceipts";
import { byteLength, decodeSnapshot, LIMITS, type Result, type Side, type Snapshot, type SnapshotIdentity, type ViewItem } from "./protocol";
import { OWN_WORDS } from "./types";

/** What main reads of one lane to publish it: words and nothing that does anything. */
export interface LanePresentation {
  readonly title: string;
  readonly draft: string;
  /** The shop the app shows now. An ask that names another shop is not part of this lane's view. */
  readonly shop: string | null;
  readonly items: readonly ChatItem[];
}

// The snapshot's framing (its keys, braces and the offset's digits) is a few hundred bytes. The rows get what the cap leaves.
const FRAMING = 512;
const MARK = "…";
const SURROGATE = /[\uD800-\uDFFF]/;

/** The protocol refuses a lone surrogate, since a Rust string cannot hold one, and an agent's text can carry one. One refused
 *  row would stop the whole view, so each becomes the replacement mark. */
function wellFormed(text: string): string {
  if (!SURROGATE.test(text)) return text;
  let out = "";
  for (const ch of text) {
    const point = ch.codePointAt(0)!;
    out += point >= 0xd800 && point <= 0xdfff ? "�" : ch;
  }
  return out;
}

/** Whether main's draft holds words its copy in a view hides: a key, which the view shows as the mask. The copy is for reading, never for
 *  writing back (item 163o): where this is true, words that still carry the mask must never replace the draft, or the key would be
 *  replaced by its mask, and a send of them would send the mask. */
export const draftHidden = (draft: string): boolean => maskSecrets(draft) !== draft;

/** `text` cut to `max` UTF-8 bytes on a whole character, with a mark where it was cut. */
function clip(text: string, max: number): string {
  if (byteLength(text) <= max) return text;
  let out = "";
  let bytes = byteLength(MARK);
  for (const ch of text) {
    const next = byteLength(ch);
    if (bytes + next > max) break;
    out += ch;
    bytes += next;
  }
  return out + MARK;
}

// The words of an ask are the ones its card shows (chat/cards/Cards.slot.tsx), from the same functions: the title, the command with its
// keys masked as `showCommand` does (a browser write's sentence is read whole, as the API wrote it, and a computer use ask is drawn
// from what the shell named), the notes that go with the command, the plan and the folder it runs in. Nothing in them is masked a
// second time: what a person approves must be exactly what the card shows, and a second pass could change it. The ask's raw tool data,
// its choices and its shop's details are not part of the words.
function approvalLines(item: ApprovalItem): string[] {
  const comp = computerAsk(item.tool?.computer);
  const said = comp ? computerWords(comp) : null;
  // a coding agent's step is one plain sentence (item 309), and its exact action follows as on the card: every file it
  // names, then the whole command; the agent's own words come last, before the folder, as they sit under the card's Details
  const plain = plainAsk(item);
  // the same text the card shows when the shell sent the command only in its step's line (CodeRabbit, #466)
  const command = item.command || (item.tool?.kind === "command" ? item.tool.line ?? item.tool.shownLine ?? "" : "");
  const lines = [item.plan ? t("card.startPlan") : said ? said.title : revealHidden(plain.title) || t("card.approvalNeeded")];
  lines.push(...plain.files.map(revealHidden));
  if (said) lines.push(said.lines);
  else if (command && item.whole) {
    const whole = revealHidden(command);
    lines.push(whole);
    if (whole !== command) lines.push(t("card.cmdHidden"));
  } else if (command) {
    const shown = showCommand(command);
    lines.push(shown.text);
    if (shown.unmasked) lines.push(t("card.cmdMayHoldKey"));
    if (shown.hidden) lines.push(t("card.cmdHidden"));
  }
  if (item.plan) lines.push(revealHidden(item.plan));
  if (plain.reworded && item.title.trim()) lines.push(t("card.askedAs", { title: revealHidden(item.title) }));
  if (item.cwd) lines.push(t("card.inCwd", { cwd: revealHidden(item.cwd) }));
  return lines;
}
const approvalWords = (item: ApprovalItem): string => approvalLines(item).join("\n");

/** What the window needs to draw an ask as a card with buttons: the card's title, the whole of what it asks for, and the choices it
 *  may offer, with the card's own words for each. Null for an ask that stays words only: one this build cannot answer, one that
 *  needs a helper to pass it on to its owner, one of a shop whose role limits what may be decided, and one with no choice to offer
 *  the window. The window offers every button main's card shows for it (item 265): Deny, Approve, Allow for the rest of this chat, and a coding
 *  session's Always allow in this project. `rule` is the rule Always allow would keep, which is part of what is answered. */
export interface AskParts {
  readonly title: string;
  readonly exactAction: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly rule?: string | null;
}

/** What main's card reads of an approval, besides the approval: its buttons, the lines Kit says under the command, and the rule Always
 *  allow would keep (code/KitCardParts.tsx). A projection that has no card of main's to read gives the plain card's buttons. */
export interface CardReading {
  readonly buttons: readonly CardButton[];
  readonly says: readonly string[];
  readonly rule: string | null;
}
export const plainCard = (item: ApprovalItem): CardReading => ({ buttons: ANSWER_BUTTONS.filter((b) => item.choices.includes(b.choice)), says: [], rule: null });

export function askParts(item: ApprovalItem, card: CardReading = plainCard(item)): AskParts | null {
  if (item.outdated || item.passOn || item.shop) return null;
  const options = card.buttons.map((b) => ({ id: buttonId(b), label: t(b.label) }));
  if (options.length === 0) return null;
  const lines = approvalLines(item);
  // Kit's words go under the command as the card draws them, after it and before the plan and the folder
  if (card.says.length) lines.splice(Math.min(lines.length, 2), 0, ...card.says);
  const rule = card.rule;
  // a title the protocol cannot carry as a title is not cut: the whole of it goes with the rest, under the card's plain one
  if (byteLength(lines[0]) > LIMITS.labelBytes) return { title: t("card.approvalNeeded"), exactAction: lines.join("\n"), options, rule };
  return { title: lines[0], exactAction: lines.slice(1).join("\n"), options, rule };
}

/** The option of a question that is the person's own words: the card's "Other…" row, or its text field for a question with no choices. */
export { OWN_WORDS };
const choiceId = (i: number): string => `c${i}`;
/** A question's choices as its card lists them: the ones with words, in order (chat/cards/Cards.slot.tsx `Clarify`). */
const questionChoices = (item: ClarifyItem): string[] => item.choices?.filter((c) => c.trim()) ?? [];

/** A question as a card with buttons in the window (item 265): its words as the title, a button for each choice, and the person's own
 *  words, as main's card offers them. Null for a question the protocol's one choice and one text cannot carry, so it stays words: several
 *  questions at once (an interview) and one that takes several picks. A choice whose words do not fit a label is no button either, since
 *  a label is never cut. */
export function questionParts(item: ClarifyItem): AskParts | null {
  if ((item.questions?.length ?? 0) > 1 || item.expired) return null;
  const choices = questionChoices(item);
  if (item.multi && choices.length > 0) return null;
  // one option is kept for the person's own words
  if (choices.length >= LIMITS.options) return null;
  const labels = choices.map((c) => revealHidden(c));
  if (labels.some((l) => byteLength(l) > LIMITS.labelBytes)) return null;
  const options = [...labels.map((label, i) => ({ id: choiceId(i), label })), { id: OWN_WORDS, label: t(choices.length ? "card.otherOne" : "card.yourAnswer") }];
  const question = revealHidden(item.question);
  if (byteLength(question) > LIMITS.labelBytes) return { title: t("card.question"), exactAction: question, options };
  return { title: question, exactAction: "", options };
}

/** The answer a question's card sends for `id`: the choice exactly as the agent gave it, never the window's copy of its words, or the
 *  person's own words for the text option. Null for an option the question does not offer, and for own words that are empty. */
export function questionAnswer(item: ClarifyItem, id: string, text: string): string | null {
  if (id === OWN_WORDS) return text.trim() || null;
  const at = /^c(0|[1-9]\d*)$/.exec(id);
  const choices = questionChoices(item);
  return at && Number(at[1]) < choices.length ? choices[Number(at[1])] : null;
}

/** Everything that makes up what the person sees of an ask and may answer: its identity, its words, its choices, the rule it would keep
 *  and the shop. A change of any of it is a new presentation, and a receipt for the old one opens nothing (askReceipts.ts). */
export function askPrint(item: Pick<ApprovalItem, "id" | "request_id">, parts: AskParts, shop: string | null): string {
  return JSON.stringify([item.id, item.request_id, parts.title, parts.exactAction, parts.options, parts.rule ?? null, shop]);
}

/** How a projection puts asks in the view as cards with buttons. Without one, every ask is words only (163d). */
export interface AskStamper {
  /** The stamp of an ask that is open to answer, which the projection publishes with its choices. */
  live(item: ApprovalItem | ClarifyItem, parts: AskParts, shop: string | null): Stamp;
  /** The stamp of an ask that was answered here or elsewhere and is published settled. */
  settled(item: ApprovalItem | ClarifyItem): Stamp;
  /** Whether an answer to it is on its way. */
  pending(item: ApprovalItem | ClarifyItem): boolean;
  /** Whether a question is drawn as a card the window answers (item 265); words only when absent. */
  questions?: boolean;
  /** False when approvals stay words only, for a lane whose access answers questions alone. */
  approvals?: boolean;
  /** What main's card reads of the approval (its buttons and Kit's words); the plain card's when absent. */
  card?(item: ApprovalItem): CardReading;
}
function clarifyWords(item: ClarifyItem): string {
  const lines = [item.question, ...(item.choices ?? [])];
  for (const q of item.questions ?? []) lines.push(q.question, ...(q.choices ?? []));
  return lines.filter(Boolean).map(revealHidden).join("\n");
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

/** An approval as a card with buttons while it is open and as its settled line once it is, when the projection has a stamper and the
 *  ask can be answered from a window; null otherwise, and the ask is words as before. */
function askRow(item: ApprovalItem, shop: string | null, ctx: Ctx): Row | null {
  const asks = ctx.asks;
  const parts = asks && asks.approvals !== false ? askParts(item, asks.card?.(item)) : null;
  if (!asks || !parts || byteLength(item.request_id) > LIMITS.idBytes) return null;
  const ref = { kind: "ask", askKind: "approval", itemId: item.id, requestId: item.request_id, title: parts.title, exactAction: parts.exactAction } as const;
  let view: ViewItem | null = null;
  if (askOpen(ctx.items as ChatItem[], item)) {
    view = { ...ref, ...asks.live(item, parts, shop), options: parts.options, state: asks.pending(item) ? "pending" : "open" };
  } else if (item.resolved) {
    // what settled it is its one option, in the card's own words for it: the view shows no buttons and says what was chosen
    view = { ...ref, ...asks.settled(item), options: [{ id: item.resolved, label: t(ALLOW_LABEL[item.resolved]) }], state: "settled" };
  }
  return view && { view, size: byteLength(JSON.stringify(view)) + 1 };
}

/** A question as a card with its choices while it is open, and as its answer once it has one (item 265); null otherwise, and it is words. */
function questionRow(item: ClarifyItem, shop: string | null, ctx: Ctx): Row | null {
  const asks = ctx.asks;
  const parts = asks?.questions ? questionParts(item) : null;
  if (!asks || !parts || byteLength(item.request_id) > LIMITS.idBytes) return null;
  const ref = { kind: "ask", askKind: "clarification", itemId: item.id, requestId: item.request_id, title: parts.title, exactAction: parts.exactAction } as const;
  let view: ViewItem | null = null;
  if (item.answer === undefined && askOpen(ctx.items as ChatItem[], item)) {
    view = { ...ref, ...asks.live(item, parts, shop), options: parts.options, state: asks.pending(item) ? "pending" : "open" };
  } else if (item.answer !== undefined) {
    // the answer is the person's own words, so it is masked as their messages are, and cut to a label as the settled line shows it
    const label = clip(maskSecrets(wellFormed(item.answer)), LIMITS.labelBytes) || MARK;
    view = { ...ref, ...asks.settled(item), options: [{ id: "answered", label }], state: "settled" };
  }
  return view && { view, size: byteLength(JSON.stringify(view)) + 1 };
}

function build(item: ChatItem, shop: string | null, ctx: Ctx): Built {
  let words: string;
  let ask = false;
  switch (item.kind) {
    case "user": case "assistant": case "system": words = item.text; break;
    // what the chat itself shows of an answer still being written (its whole lines after the latest tool call), never the raw turn
    // and, once the turn has ended, its one line first ("Worked for 2m 41s · 6 steps"), as the lane's owner-view line says it (item 251q):
    // the window has no steps to open, so the line is all it can say of the work. It rides in the text row, since the wire has no other kind
    case "activity": words = [finishedLine(item.turn), answerSoFar(item.turn)].filter(Boolean).join("\n"); break;
    case "approval":
      // another shop's ask is no part of this view
      if (item.shop && item.shop.id !== shop) return null;
      words = approvalWords(item);
      ask = true;
      break;
    case "clarify": words = clarifyWords(item); ask = true; break;
    default: return null;
  }
  // an id the protocol cannot carry (empty, over its cap) is a row nothing could address
  if (!item.id || byteLength(item.id) > LIMITS.idBytes) return null;
  // a message, a note or an answer in progress is masked; an ask is shown as its card shows it (above)
  const text = ask ? wellFormed(words) : maskSecrets(wellFormed(words));
  if (!text) return null;
  // An ask is read whole before it is answered: one over the cap is refused, never cut to fit. Any other row is cut, since its
  // full text stays in main and one long answer must not stop the lane from showing at all.
  if (ask && byteLength(text) > LIMITS.textBytes) return "ask_too_large";
  if (item.kind === "approval" || item.kind === "clarify") {
    const card = item.kind === "approval" ? askRow(item, shop, ctx) : questionRow(item, shop, ctx);
    if (card) return card;
  }
  const view: ViewItem = { kind: "text", itemId: item.id, text: ask ? text : clip(text, LIMITS.textBytes) };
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
  return decodeSnapshot({ kind: "snapshot", identity, view: { kind: "lane", title, draft, offset: omitted, hasMore: omitted > 0, items: page, ...(side ? { side } : {}) } });
}
