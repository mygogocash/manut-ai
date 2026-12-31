// What the chat box carries above its text besides files and folders (item 97): a note on a piece of an answer the person
// selected, and the context of another chat brought in by a drag or "Bring context from…". Each is a chip the person reads
// and removes; nothing here sends, runs or approves anything. On Send the chips go out first, as plain text in front of
// what was typed, and the bubble then draws them as the person's own quote (Bubble.tsx with `splitSent`).
//
// The form a note goes out in, written down once (docs/decisions.md, 26 Nov 2026): each line of the selection after `> `
// (an empty line as `>` alone), a line saying how much was cut when it was cut, then the note on its own line after the
// person's word for it ("Note: ..."). A chat's context goes as one block: a line naming the chat, a line saying the app
// copied it and that it is not the person speaking and gives no permission, the labelled parts, and a line ending it.
// Blocks are parted by a blank line, and the typed message comes last. A block never holds a blank line of its own, so
// `splitSent` can find each one again in a sent message.
//
// A note on lines selected in the Diff beside a lane (item 146) also carries where they are, `at`: the file, and the line range
// when git's hunk headers numbered the lines. It goes out as the quote's first line, `path:L12-L18` (Paradev's form for a comment
// on lines, with its words for lines that are not the new file's), so the agent is told the place as well as the lines, which are
// quoted as a patch fragment with their `+` and `-`. A range of deleted lines is numbered as the file was before the change, and
// says so. Nothing is sent by adding it: the chip waits above the box like any other.
//
// Kept on this computer by workspace and chat (`manut.box.carry`), beside that chat's unsent text (app/drafts.ts), so a restart keeps
// them. Each chip carries the shop or the coding account it was made under (`Scope`): a chip made under one is refused, and
// never sent, in a chat under another (`scopeRefusal`). Since item 121 a chip also carries every shop whose chat's context the
// coding chat it came from took in (`through`, kept by chat as `manut.box.through` when a send takes chips), so a shop's context
// cannot reach another shop by way of a coding chat: it is refused anywhere one of those shops differs.
import { useSyncExternalStore } from "react";
import { SHOP_SEP } from "../../app/draftCut";
import { isCodingKey, isShopId, isUnfiled, onAdopt, onShopMoved, shopOf, slotOf } from "../../app/draftScope";
import { t } from "../../i18n";
import { changes } from "../../lib/changes";
import { isSafeKey, ownOf } from "../../lib/safeKey";
import type { DiffRange, RangeSide } from "../activity/diffLayout";
import type { NoteAt } from "../activity/diffNote";
import { cutQuote, QUOTE_MAX, quoteLines } from "./quote";

export type { NoteAt };
// the pure part of how a note quotes its selection lives in quote.ts, so the code that shows a picked element can say it without the chips
export { cutQuote, QUOTE_MAX };

/** The most notes one message carries. */
export const NOTES_MAX = 8;
/** The longest a note's own words may be. */
const NOTE_MAX = 500;
/** The most chats' context one message carries. */
export const THREADS_MAX = 3;

/** What a chat belongs to: a team chat to the shop every page shows (`shop`, "" when the runtime lists none), a coding chat to
 *  the account its agent runs as (`account`, `<cli>:<account>`, none for an agent with no accounts). `through`: every shop
 *  whose chat's context the chat took in before (item 121), which its own chips carry on. */
export interface Scope {
  shop?: string;
  account?: string;
  through?: string[];
}

/** Every shop a chip's content has passed through: the shop it was made under and the shops its chat took in. */
const shopsOf = (s: Scope): string[] => [...(s.shop !== undefined ? [s.shop] : []), ...(s.through ?? [])];

/** Anchor validity for a revision-bound code or visual review note (UX E04, #1118). */
export type AnchorStatus = "valid" | "moved" | "missing";

/** Visual element anchor captured from a preview pick so later revisions can detect moved or missing targets. */
export interface VisualAnchor {
  tag: string;
  component: string | null;
  selector?: string;
  text?: string;
}

/** Optional revision metadata attached to a note chip. */
export interface NoteAnchorMeta {
  anchorRev?: string;
  anchorStatus?: AnchorStatus;
  visualAnchor?: VisualAnchor;
}

/** A note on a selection. `more`: characters of the selection left out past QUOTE_MAX (0: none). */
export interface NoteChip {
  kind: "note";
  id: string;
  quote: string;
  more: number;
  note: string;
  scope: Scope;
  /** Where the quote is, for lines selected in a diff (item 146); none for a note on any other text. */
  at?: NoteAt;
  /** Revision or preview generation that this note was anchored to (UX E04, #1118). */
  anchorRev?: string;
  /** Whether the anchor still matches the current revision without silently jumping. */
  anchorStatus?: AnchorStatus;
  /** Visual selector and component metadata for preview picks. */
  visualAnchor?: VisualAnchor;
}

/** Another chat's context: `ref` names that chat (so the same one is not brought twice), `text` is exactly what goes. */
export interface ThreadChip {
  kind: "thread";
  id: string;
  ref: string;
  title: string;
  text: string;
  scope: Scope;
}

export type Carried = NoteChip | ThreadChip;

/** Why a chip made under `from` may not go to a chat under `to`: another shop, or another account of the same agent; null when
 *  it may. Every shop the chip passed through counts (item 121): a coding chat that took in one shop's context gives chips that
 *  another shop's chat refuses. A side that names no shop (a coding chat) or no account (a team chat, an agent with none) is no
 *  reason. */
export function scopeRefusal(from: Scope, to: Scope): "shop" | "account" | null {
  if (to.shop !== undefined && shopsOf(from).some((shop) => shop !== to.shop)) return "shop";
  const cli = (a: string) => a.slice(0, a.indexOf(":") + 1 || a.length);
  if (from.account && to.account && cli(from.account) === cli(to.account) && from.account !== to.account) return "account";
  return null;
}

/** A chip's refusal in the person's words, or null. */
export const refusalWords = (why: "shop" | "account" | null): string | null => (why ? t(why === "shop" ? "carry.otherShop" : "carry.otherAccount") : null);

let seq = 0;
const newId = () => `c${Date.now().toString(36)}${(seq += 1)}`;

/** A note chip for `selection` with the person's `note` (one line, at most NOTE_MAX), or null for an empty selection. `at` is where
 *  the selection is, when it was lines of a diff. `meta` optionally attaches a revision-bound anchor (UX E04, #1118). */
export function noteChip(selection: string, note: string, scope: Scope, id: string = newId(), at?: NoteAt, meta?: NoteAnchorMeta): NoteChip | null {
  const { quote, more } = cutQuote(selection);
  if (!quote.trim()) return null;
  const anchorRev = meta?.anchorRev?.trim().slice(0, 120) || undefined;
  const anchorStatus = meta?.anchorStatus && ANCHOR_STATUSES.includes(meta.anchorStatus) ? meta.anchorStatus : undefined;
  const visualAnchor = meta?.visualAnchor ? readVisualAnchor(meta.visualAnchor) : undefined;
  return {
    kind: "note",
    id,
    quote,
    more,
    note: note.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX),
    scope,
    ...(at ? { at } : {}),
    ...(anchorRev ? { anchorRev } : {}),
    ...(anchorStatus ? { anchorStatus } : {}),
    ...(visualAnchor ? { visualAnchor } : {}),
  };
}

/** Where a note's lines are, as it says it: `src/a.ts:L12-L18`, `src/a.ts:L12` for one line, the file alone when no hunk header
 *  numbered the lines. Lines that are not the new file's are named: deleted lines (numbered as the file was before the change) and a
 *  range across deleted and added lines (numbered as the file is after it). */
export function atText(at: NoteAt): string {
  const r = at.range;
  if (!r) return at.file;
  const lines = r.from === r.to ? `L${r.from}` : `L${r.from}-L${r.to}`;
  const side = r.side === "old" ? t("carry.at.old") : r.side === "mixed" ? t("carry.at.mixed") : "";
  return `${at.file}:${lines}${side ? ` (${side})` : ""}`;
}

/** `list` with `chip` added at the end, or the reason it was not: a ninth note, a fourth chat, or the same chat again. */
export function addCarried(list: readonly Carried[], chip: Carried): { list: Carried[]; refused: "notes" | "threads" | "same" | null } {
  if (chip.kind === "note" && list.filter((c) => c.kind === "note").length >= NOTES_MAX) return { list: [...list], refused: "notes" };
  if (chip.kind === "thread") {
    if (list.some((c) => c.kind === "thread" && c.ref === chip.ref)) return { list: [...list], refused: "same" };
    if (list.filter((c) => c.kind === "thread").length >= THREADS_MAX) return { list: [...list], refused: "threads" };
  }
  return { list: [...list, chip], refused: null };
}

/** A note as it goes out: its quoted lines, the cut line when it was cut, then the note. */
export function noteBlock(c: Pick<NoteChip, "quote" | "more" | "note" | "at">): string {
  return quoteLines(c, c.at ? atText(c.at) : undefined);
}

/** The message as it goes: each chip that may go to a chat under `scope`, in the order added, then `body`, a blank line
 *  between each. Chips refused there are left out (the box shows them as refused). */
export function withCarried(body: string, list: readonly Carried[], scope: Scope): string {
  const blocks = list.filter((c) => !scopeRefusal(c.scope, scope)).map((c) => (c.kind === "note" ? noteBlock(c) : c.text));
  const typed = body.trim();
  return [...blocks, typed].filter(Boolean).join("\n\n");
}

/** The chips that may go to a chat under `scope` (what a Send takes and clears). */
export const goes = (list: readonly Carried[], scope: Scope): Carried[] => list.filter((c) => !scopeRefusal(c.scope, scope));

/** The first words of `text` on one line, at most `max` characters, with "…" when there was more. */
export function firstWords(text: string, max = 32): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max).trimEnd()}…` : one;
}

/** The last two parts of a path (`checkout/Pay.tsx`), for a chip that has little room: enough to tell two files of one name apart. */
const shortPath = (file: string): string => file.split("/").filter(Boolean).slice(-2).join("/");

const noteWords = (c: NoteChip): string => {
  const q = `“${firstWords(c.quote, 28)}”`;
  return c.note ? `${q} · ${c.note}` : q;
};

/** What a chip says: a note as “first words…” · the note, a chat's context as its title. A note on lines of a diff begins with the
 *  file (its last two parts) and the lines. */
export function chipWords(c: Carried): string {
  if (c.kind === "thread") return c.title;
  return c.at ? `${atText({ ...c.at, file: shortPath(c.at.file) })} · ${noteWords(c)}` : noteWords(c);
}

/** What a chip's tooltip says: its words, with the whole path of a note on lines of a diff. */
export const chipTitle = (c: Carried): string => (c.kind === "note" && c.at ? `${atText(c.at)} · ${noteWords(c)}` : chipWords(c));

// ---- reading a sent message back ------------------------------------------------------------------------------------

/** A sent message's own quotes, the chats' context it carried, and what was typed. */
export interface SentParts {
  quotes: { quote: string; note: string }[];
  contexts: { title: string; body: string }[];
  rest: string;
}

/** All 5 supported locales' carried-context header templates (`carry.ctx.head` in each locale's `carry.ts`). Kept inline so
 *  multi-language stripping works synchronously even before non-active lazy dictionary chunks are fetched. */
export const ALL_CTX_HEAD_TEMPLATES: readonly string[] = [
  'Context from the chat "{title}":',
  'บริบทจากแชต "{title}":',
  'チャット「{title}」からの文脈:',
  '채팅 "{title}"의 맥락:',
  '来自聊天“{title}”的上下文：',
];

/** All 5 supported locales' carried-quote note prefixes (`carry.noteLine` in each locale's `carry.ts`). */
export const ALL_NOTE_LINE_PREFIXES: readonly string[] = [
  "Note: ",
  "โน้ต: ",
  "メモ: ",
  "메모: ",
  "备注：",
];

const templateToPattern = (template: string, slot: string): RegExp => {
  const marker = "\u0000";
  const filled = template.replace(`{${slot}}`, marker);
  const esc = filled.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(marker, "(.+)");
  return new RegExp(`^${esc}$`);
};

const ALL_CTX_HEAD_PATTERNS: readonly RegExp[] = ALL_CTX_HEAD_TEMPLATES.map((tpl) => templateToPattern(tpl, "title"));

/** The pattern of a dictionary line with one `{slot}` in it, the slot taken as (.+). */
const linePattern = (key: "carry.ctx.head" | "carry.ctx.end", slot: string): RegExp => {
  const marker = "\u0000";
  const filled = t(key, { [slot]: marker });
  const esc = filled.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(marker, "(.+)");
  return new RegExp(`^${esc}$`);
};

/** `text` split into the blocks `withCarried` put in front of it and the message typed after them. A note block is found by
 *  its `>` lines in any language; a chat's context by its first line in the current language, or across all 5 supported
 *  languages when `allLanguages` is set (used by free-tier privacy stripping so language switches never leak prior context). */
export function splitSent(text: string, opts?: { allLanguages?: boolean }): SentParts {
  const out: SentParts = { quotes: [], contexts: [], rest: text };
  const parts = text.split(/\n\n/);
  const activeHead = linePattern("carry.ctx.head", "title");
  const heads = opts?.allLanguages ? [activeHead, ...ALL_CTX_HEAD_PATTERNS] : [activeHead];
  const activeLabel = t("carry.noteLine", { note: "" });
  const labels = opts?.allLanguages ? [activeLabel, ...ALL_NOTE_LINE_PREFIXES] : [activeLabel];
  let i = 0;
  for (; i < parts.length; i++) {
    const lines = parts[i].split("\n");
    let match: RegExpExecArray | null = null;
    for (const head of heads) {
      match = head.exec(lines[0]);
      if (match) break;
    }
    if (match) {
      out.contexts.push({ title: match[1], body: lines.slice(1).join("\n") });
      continue;
    }
    // quoted lines, then at most one line (the note); a paragraph with more after its quote is the person's own text
    const isQuote = (l: string) => l === ">" || l.startsWith("> ");
    let lead = 0;
    while (lead < lines.length && isQuote(lines[lead])) lead += 1;
    if (lead === 0 || lead < lines.length - 1) break;
    // the note's label is taken off when it matches the active language (or any supported language when `allLanguages`)
    const noteLine = lead < lines.length ? lines[lead] : "";
    const matchedLabel = labels.find((lbl) => lbl && noteLine.startsWith(lbl));
    out.quotes.push({
      quote: lines.slice(0, lead).map((l) => l.slice(2)).join("\n"),
      note: matchedLabel ? noteLine.slice(matchedLabel.length) : noteLine,
    });
  }
  if (i === 0) return out;
  out.rest = parts.slice(i).join("\n\n");
  return out;
}

/** What the person typed, without the blocks a box put in front: what names a chat or a lane after its first message. */
export const bareText = (text: string): string => splitSent(text).rest;

/** Whether `body`, the message a box sends, is only `typed`, the words the person had in it: the box brought in nothing beside them, and they are
 *  not a message that is back in its box (it did not go, or is changed) with what it had brought in as text in front. Only such words may be read
 *  as a request for the team (item 383c3c). Another chat's context is told as `splitSent` tells it, in the language the app shows now. */
export function onlyTyped(body: string, typed: string): boolean {
  const words = body.trim();
  return words === typed.trim() && bareText(words) === words;
}

// ---- kept by chat ---------------------------------------------------------------------------------------------------

export const CARRY_KEY = "manut.box.carry";

const isScope = (v: unknown): v is Scope => {
  const s = v as Scope | null;
  return (
    !!s &&
    typeof s === "object" &&
    (s.shop === undefined || typeof s.shop === "string") &&
    (s.account === undefined || typeof s.account === "string") &&
    (s.through === undefined || (Array.isArray(s.through) && s.through.every((x) => typeof x === "string")))
  );
};

const SIDES: readonly RangeSide[] = ["new", "old", "mixed"];
const ANCHOR_STATUSES: readonly AnchorStatus[] = ["valid", "moved", "missing"];
const FILE_MAX = 500;
const REV_MAX = 120;

function readVisualAnchor(v: unknown): VisualAnchor | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.tag !== "string" || !o.tag.trim()) return undefined;
  const tag = o.tag.trim().slice(0, 64);
  const component = typeof o.component === "string" ? o.component.slice(0, 120) : o.component === null ? null : null;
  const selector = typeof o.selector === "string" && o.selector.trim() ? o.selector.trim().slice(0, 200) : undefined;
  const text = typeof o.text === "string" && o.text.trim() ? o.text.trim().slice(0, 200) : undefined;
  return { tag, component, ...(selector ? { selector } : {}), ...(text ? { text } : {}) };
}

/** A saved note's place, or undefined when it is not one: a file name, and a range only when both numbers are whole and above zero
 *  with the first not past the last, and a side that is known. */
function readAt(v: unknown): NoteAt | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const a = v as Record<string, unknown>;
  if (typeof a.file !== "string" || !a.file.trim()) return undefined;
  const file = a.file.slice(0, FILE_MAX);
  const r = a.range as Record<string, unknown> | undefined;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;
  if (r && typeof r === "object" && whole(r.from) && whole(r.to) && r.from <= r.to && SIDES.includes(r.side as RangeSide)) {
    const range: DiffRange = { from: r.from, to: r.to, side: r.side as RangeSide };
    return { file, range };
  }
  return { file };
}

/** One saved chip, or null when it cannot be read (a field missing or of the wrong kind). */
function readChip(v: unknown): Carried | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const c = v as Record<string, unknown>;
  const str = (k: string): string | null => (typeof c[k] === "string" ? (c[k]) : null);
  const id = str("id");
  if (!id || !isScope(c.scope)) return null;
  const quote = str("quote");
  const note = str("note");
  if (c.kind === "note" && quote?.trim() && note !== null) {
    const more = typeof c.more === "number" && Number.isInteger(c.more) && c.more > 0 ? c.more : 0;
    const at = readAt(c.at);
    const revRaw = str("anchorRev")?.trim();
    const anchorRev = revRaw ? revRaw.slice(0, REV_MAX) : undefined;
    const statusRaw = str("anchorStatus");
    const anchorStatus = statusRaw && ANCHOR_STATUSES.includes(statusRaw as AnchorStatus) ? (statusRaw as AnchorStatus) : undefined;
    const visualAnchor = readVisualAnchor(c.visualAnchor);
    return {
      kind: "note",
      id,
      quote: quote.slice(0, QUOTE_MAX),
      more,
      note: note.slice(0, NOTE_MAX),
      scope: c.scope,
      ...(at ? { at } : {}),
      ...(anchorRev ? { anchorRev } : {}),
      ...(anchorStatus ? { anchorStatus } : {}),
      ...(visualAnchor ? { visualAnchor } : {}),
    };
  }
  const ref = str("ref");
  const title = str("title");
  const text = str("text");
  if (c.kind === "thread" && ref && title !== null && text) return { kind: "thread", id, ref, title, text, scope: c.scope };
  return null;
}

/** The saved chips by chat, defensively: anything that cannot be read is left out, and the caps hold. */
export function parseCarry(raw: string | null): Record<string, Carried[]> {
  const out: Record<string, Carried[]> = {};
  let v: unknown;
  try {
    v = JSON.parse(raw ?? "{}");
  } catch {
    return out;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [key, list] of Object.entries(v as Record<string, unknown>)) {
    if (!isSafeKey(key) || !Array.isArray(list)) continue;
    let kept: Carried[] = [];
    for (const x of list) {
      const c = readChip(x);
      if (c) kept = addCarried(kept, c).list;
    }
    if (kept.length) out[key] = kept;
  }
  return out;
}

/** Where the chips are kept (localStorage; a test hands in its own). */
export interface CarryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const browserStorage = (): CarryStorage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

let storage: () => CarryStorage | null = browserStorage;
let byChat: Record<string, Carried[]> = parseCarry(storage()?.getItem(CARRY_KEY) ?? null);
const listeners = changes();
const EMPTY: readonly Carried[] = Object.freeze([]);

function saveCarry(): void {
  try {
    storage()?.setItem(CARRY_KEY, JSON.stringify(byChat));
  } catch {
    /* With no storage or a full one, changes hold for this run. */
  }
  listeners.emitSnapshot();
}

// Old boxes could mix chips from several shops. A named chip goes home, and the first workspace takes the
// rest, once. A coding chat keeps its plain key. Existing scoped chips get first claim on the box's limits.
function adoptCarry(shop: string): void {
  let changed = false;
  for (const [key, chips] of Object.entries(byChat)) {
    if (!isUnfiled(key)) continue;
    const waiting: Carried[] = [];
    for (const chip of chips) {
      const named = chip.scope.shop;
      if (!named && !shop) {
        waiting.push(chip);
        continue;
      }
      changed = true;
      if (named && !isShopId(named)) continue;
      const to = slotOf(key, named || shop);
      const kept = ownOf(byChat, to) ?? [];
      if (!kept.some((c) => c.id === chip.id)) byChat[to] = addCarried(kept, chip).list;
    }
    if (waiting.length) byChat[key] = waiting;
    else delete byChat[key];
  }
  if (changed) saveCarry();
}

onAdopt(adoptCarry);
onShopMoved(listeners.emitSnapshot);
// Hide named legacy chips before the first box draws, even if the workspace list is still loading.
adoptCarry(shopOf(""));

/** Tests: where the chips are kept, read again from it (null: the browser's own). */
export function setCarryStorage(s: CarryStorage | null): void {
  storage = s ? () => s : browserStorage;
  byChat = parseCarry(storage()?.getItem(CARRY_KEY) ?? null);
  through = parseThrough(storage()?.getItem(THROUGH_KEY) ?? null);
  adoptCarry(shopOf(""));
  listeners.emitSnapshot();
}

const chatKey = (key: string) => isSafeKey(key) && !key.includes(SHOP_SEP);

export function getCarried(key: string, shop?: string): readonly Carried[] {
  return chatKey(key) ? ownOf(byChat, slotOf(key, shop)) ?? EMPTY : EMPTY;
}

/** A deliberate sign-out (item 377, app/signOutClear.ts): the chips every chat's box carries go, in storage too, as they are part of the
 *  next message (a note holds the person's own words). What the chats took in (`through`) stays: it says which shops a chat's sent
 *  context passed through, which is what refuses a chip in another shop (item 121), and holds no words. */
export function forgetCarried(): void {
  byChat = {};
  saveCarry();
}

export function setCarried(key: string, list: readonly Carried[], shop?: string): void {
  if (!chatKey(key)) return;
  const slot = slotOf(key, shop);
  if (list.length) byChat[slot] = [...list];
  else delete byChat[slot];
  saveCarry();
}

/** Add `chip` to chat `key`'s box; the reason when it was not added. */
export function carry(key: string, chip: Carried): "notes" | "threads" | "same" | null {
  const r = addCarried(getCarried(key), chip);
  if (!r.refused) setCarried(key, r.list);
  return r.refused;
}

/** Take chip `id` out of chat `key`'s box. */
export const dropCarried = (key: string, id: string): void => setCarried(key, getCarried(key).filter((c) => c.id !== id));

// ---- the shops a coding chat took in (item 121) ----------------------------------------------------------------------
//
// A team chat has no such record (item 383c3b). It belongs to one shop, which its scope names, and takes in nothing that passed through any
// other (`scopeRefusal`), so there is nothing more to say of it. And its key is the same in every shop ("buddy"): kept under that, what one
// shop's chat took in was said of the other's too, which then refused its own shop's chats.

export const THROUGH_KEY = "manut.box.through";

/** The record by coding chat, defensively: a chat's entry is the strings of its list, anything else is left out, and so is a team chat's,
 *  which was kept too before item 383c3b. */
function parseThrough(raw: string | null): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  try {
    const v: unknown = JSON.parse(raw ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return out;
    for (const [key, list] of Object.entries(v as Record<string, unknown>)) {
      if (!isSafeKey(key) || !isCodingKey(key)) continue;
      out[key] = Array.isArray(list) ? [...new Set(list.filter((x): x is string => typeof x === "string"))] : [];
    }
  } catch {
    /* none kept */
  }
  return out;
}

let through: Record<string, string[]> = parseThrough(storage()?.getItem(THROUGH_KEY) ?? null);

/** Every shop whose chat's context coding chat `key` took in, by any chip a send took there; none for a team chat. */
export const throughOf = (key: string): string[] => ownOf(through, key) ?? [];

/** A send in chat `key` took `chips`: when it is a coding chat, every shop they passed through is the chat's now, for the chips made of it later. */
export function tookIn(key: string, chips: readonly Carried[]): void {
  if (!isSafeKey(key) || !isCodingKey(key)) return;
  const shops = [...new Set([...throughOf(key), ...chips.flatMap((c) => shopsOf(c.scope))])];
  if (shops.length === throughOf(key).length) return;
  through = { ...through, [key]: shops };
  try {
    storage()?.setItem(THROUGH_KEY, JSON.stringify(through));
  } catch {
    /* no storage, or full: it holds for this run */
  }
}

/** `scope`, the scope of chat `key`, with the shops that chat took in (`through`) when it took any. */
export function withThrough(key: string, scope: Scope): Scope {
  const shops = throughOf(key);
  return shops.length ? { ...scope, through: shops } : scope;
}

/** Chat `key`'s chips, for its box. */
export function useCarried(key: string, shop?: string): readonly Carried[] {
  return useSyncExternalStore(
    (l) => {
      return listeners.subscribe(l);
    },
    () => getCarried(key, shop),
    () => getCarried(key, shop),
  );
}
