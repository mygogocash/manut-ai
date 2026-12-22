// What ChatGPT remembers about the person, brought over by pasting it (item 311). A data export does not hold ChatGPT's memory,
// but its Settings › Personalization › Memory lists each thing it remembers on a line of its own, which a person can copy. The
// pasted text becomes one fact per line, shown for the person to change or drop before any is kept; Save then tells Manut
// each one through `memory.remember`, the same op Customize's Remember box uses, so `@manut/shop-memory`'s rules (the length of
// a fact, a fact known already, the most the team holds) apply in the runtime as they do there, and its refusals are said in
// the memory page's words.
import { MAX_TEXT } from "@manut/shop-memory";
import { memoryStep } from "../pages/memory";
import type { MemoryFact } from "../runtime/memory";
import { factTextRefusal } from "../runtime/memory";

/** The most facts one paste is split into, so a paste of a whole page by mistake does not become hundreds of rows. */
const MAX_PASTED = 100;

/** One fact per line of the paste: list marks ("-", "•", "*", "1.") and the spaces around taken off, blank lines and a line said
 *  twice left out. */
export function splitFacts(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*•·‣◦]|\d{1,3}[.)])\s+/, "").trim();
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
    if (out.length >= MAX_PASTED) break;
  }
  return out;
}

/** Why a fact cannot be kept as it is written: blank, longer than a fact may be, or looking like it holds a password, a card
 *  number or a full ID number, which memory never keeps (item 364; the package's own reason, said in the memory page's words). */
export type FactProblem = "blank" | "long" | "looks_like_password" | "looks_like_card_number" | "looks_like_id_number";

/** Why a fact cannot be kept as it is written, or null. */
export function factProblem(text: string): FactProblem | null {
  if (!text.trim()) return "blank";
  const refused = factTextRefusal(text.trim());
  if (refused === null) return null;
  if (refused !== "invalid_text") return refused;
  return text.trim().length > MAX_TEXT ? "long" : "blank";
}

export interface SaveResult {
  saved: number;
  /** facts the team knew already */
  known: number;
  /** facts not kept, each with the runtime's reason in the page's words */
  failed: { text: string; message: string }[];
}

interface Calls {
  memoryList(): Promise<{ shop: string | null; facts: MemoryFact[] }>;
  memoryRemember(shop: string | null, text: string): Promise<{ fact: MemoryFact }>;
}

/** Tells Manut each fact, one at a time, for the shop the list is read for (as Customize names it). A fact the team knows
 *  already is counted, not refused; a full memory stops there, and the facts after it are not sent. */
export async function saveFacts(calls: Calls, facts: readonly string[]): Promise<SaveResult> {
  const out: SaveResult = { saved: 0, known: 0, failed: [] };
  const list = await memoryStep(() => calls.memoryList(), false);
  if (!list.ok) {
    out.failed = facts.map((text) => ({ text, message: list.message }));
    return out;
  }
  const shop = list.value.shop;
  for (let i = 0; i < facts.length; i++) {
    const text = facts[i].trim();
    const r = await memoryStep(() => calls.memoryRemember(shop, text), false);
    if (r.ok) out.saved++;
    else if (r.code === "already_known") out.known++;
    else {
      out.failed.push({ text, message: r.message });
      if (r.code === "full") {
        for (const rest of facts.slice(i + 1)) out.failed.push({ text: rest.trim(), message: r.message });
        break;
      }
    }
  }
  return out;
}
