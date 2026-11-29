import { computerWords } from "../chat/cards/computerCard";
import { computerAsk } from "../computer/computer";
import { t } from "../i18n";
import { maskSecrets, revealHidden, showCommand } from "../lib/secrets";
import { answerSoFar } from "../state/activity";
import type { ApprovalItem, ChatItem, ClarifyItem } from "../state/types";
import { byteLength, decodeSnapshot, LIMITS, type Result, type Snapshot, type SnapshotIdentity, type ViewItem } from "./protocol";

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
function approvalWords(item: ApprovalItem): string {
  const comp = computerAsk(item.tool?.computer);
  const said = comp ? computerWords(comp) : null;
  const lines = [item.plan ? t("card.startPlan") : said ? said.title : revealHidden(item.title) || t("card.approvalNeeded")];
  if (said) lines.push(said.lines);
  else if (item.command && item.whole) {
    const whole = revealHidden(item.command);
    lines.push(whole);
    if (whole !== item.command) lines.push(t("card.cmdHidden"));
  } else if (item.command) {
    const shown = showCommand(item.command);
    lines.push(shown.text);
    if (shown.unmasked) lines.push(t("card.cmdMayHoldKey"));
    if (shown.hidden) lines.push(t("card.cmdHidden"));
  }
  if (item.plan) lines.push(revealHidden(item.plan));
  if (item.cwd) lines.push(t("card.inCwd", { cwd: revealHidden(item.cwd) }));
  return lines.join("\n");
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

function rowOf(item: ChatItem, shop: string | null): Built {
  if (item.kind === "approval" || item.kind === "clarify") return build(item, shop);
  const kept = built.get(item);
  if (kept && kept.shop === shop) return kept.row;
  const row = build(item, shop);
  built.set(item, { shop, row });
  return row;
}

function build(item: ChatItem, shop: string | null): Built {
  let words: string;
  let ask = false;
  switch (item.kind) {
    case "user": case "assistant": case "system": words = item.text; break;
    // what the chat itself shows of an answer still being written (its whole lines after the latest tool call), never the raw turn
    case "activity": words = answerSoFar(item.turn); break;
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
  const view: ViewItem = { kind: "text", itemId: item.id, text: ask ? text : clip(text, LIMITS.textBytes) };
  // its bytes in the snapshot, with the comma that follows it, counted once for as long as the row is kept
  return { view, size: byteLength(JSON.stringify(view)) + 1 };
}

const shownKinds = new Set<ChatItem["kind"]>(["user", "assistant", "system", "activity", "approval", "clarify"]);

/** The newest rows of a lane that fit one snapshot, as read-only text. Explicit fields, built one at a time, so a closure, a tool's
 *  payload, a credential or another chat's row cannot ride along by being on the object. An ask over the cap refuses the whole view,
 *  and nothing is cut to fit but a row that is not an ask. */
export function projectLane(identity: SnapshotIdentity, lane: LanePresentation): Result<Snapshot> {
  if (identity.target.kind !== "lane") return { ok: false, reason: "wrong_target" };
  const title = clip(maskSecrets(wellFormed(lane.title)), LIMITS.labelBytes);
  const draft = clip(maskSecrets(wellFormed(lane.draft)), LIMITS.draftBytes);
  let room = LIMITS.snapshotBytes - FRAMING - byteLength(JSON.stringify([identity, title, draft]));
  const page: ViewItem[] = [];
  const ids = new Set<string>();
  let i = lane.items.length - 1;
  for (; i >= 0 && page.length < LIMITS.items; i--) {
    const item = lane.items[i];
    // two rows with one id would refuse the view: the newer wins
    if (ids.has(item.id)) continue;
    const row = rowOf(item, lane.shop);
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
  return decodeSnapshot({ kind: "snapshot", identity, view: { kind: "lane", title, draft, offset: omitted, hasMore: omitted > 0, items: page } });
}
