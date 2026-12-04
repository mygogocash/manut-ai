import { changes } from "../lib/changes";
import { cutDraft, DRAFT_CAP, endOfPoints } from "./draftCut";
// Unsent composer text per chat (a bot's name, or a SESSIONS chat's key). The composer reads its chat's draft
// when it mounts and writes every change here; the resume snapshot (resume.ts) saves the map, so a draft
// survives switching chats, a reload, a quit and an update restart.
const MAX_LEN = DRAFT_CAP;
/** The most a draft holds, in characters: what a second window's box allows too, so it never types what main would cut. */
export const MAX_DRAFT = MAX_LEN;

const drafts = new Map<string, string>();
/** The chats whose draft was put back short of some of its words (item 324, `putWordsBack`): the box says so when the person comes
 *  back, for as long as the draft is the one that was put back. Kept for as long as the page lives, as the drafts are. */
const leftOut = new Set<string>();
const fns = changes();

export function getDraft(key: string): string {
  return drafts.get(key) ?? "";
}

export function setDraft(key: string, text: string): void {
  const t = cutDraft(text);
  if ((drafts.get(key) ?? "") === t) return;
  // a draft that changed is no longer the one that was put back short
  leftOut.delete(key);
  if (t) drafts.set(key, t);
  else drafts.delete(key);
  fns.emitSnapshot();
}

/** What a draft holds once a send has taken `sent` from it (item 248). A send that ends later than it began (Home makes a
 *  thread first; a picture is attached first) leaves the box open, so words typed meanwhile are the next message's: they
 *  stay, and what the send took does not come back with them. Words typed after the sent ones lose the gap between the two
 *  (the Enter or the space the person put there). Anything else the person did to the sent words, such as editing them,
 *  leaves the box as they made it: nothing they typed is ever dropped. */
export function leftOfDraft(sent: string, now: string): string {
  if (now === sent) return "";
  return now.startsWith(sent) ? now.slice(sent.length).replace(/^\s+/, "") : now;
}

/** What a chat is left with when the words of the files made by Attach as file are put back (item 324): those words first, then what
 *  the person typed after them. A draft holds MAX_LEN code points, as the box counts them, and each such file is past that alone, so the
 *  person's own words take their room first and whole, and the files' words, in the order they were made, fill what is left and are cut
 *  at its end. `cut` says that some words did not fit, so the box can tell the person when they come back. */
export function wordsBack(kept: readonly string[], typed: string): { text: string; cut: boolean } {
  const own = typed.trim() ? typed : "";
  const joined = kept.join("\n\n");
  // the person's words are counted whole, spaces and all, which is never less than the draft counts of them; the blank line between
  // them and the files' words costs two
  let ownPoints = 0;
  for (const _ of own) ownPoints += 1;
  const room = own ? Math.max(0, MAX_LEN - ownPoints - 2) : MAX_LEN;
  const head = joined.slice(0, endOfPoints(joined, 0, room));
  const whole = [head, own].filter((words) => words.trim()).join("\n\n");
  // only when the person's own words are past a draft alone does the store's cut touch them, and then it says so
  const text = cutDraft(whole);
  return { text, cut: joined.slice(head.length).trim() !== "" || text !== whole };
}

/** Puts those words back as `key`'s draft, in one write, and notes (`draftLeftOut`) that some did not fit. */
export function putWordsBack(key: string, kept: readonly string[], typed: string): void {
  const { text, cut } = wordsBack(kept, typed);
  setDraft(key, text);
  if (cut && text) leftOut.add(key);
  else leftOut.delete(key);
}

/** Whether `key`'s draft was put back short of some of its words and is still as it was put back. */
export function draftLeftOut(key: string): boolean {
  return leftOut.has(key);
}

export function allDrafts(): Record<string, string> {
  return Object.fromEntries(drafts);
}

/** Put saved drafts back (a draft already typed in this page load wins). */
export function loadDrafts(saved: Record<string, string>): void {
  for (const [k, v] of Object.entries(saved)) if (!drafts.has(k) && v) drafts.set(k, cutDraft(v));
}

export function onDraftChange(fn: () => void): () => void {
  return fns.subscribe(fn);
}

/** Tests only. */
export function clearDrafts(): void {
  drafts.clear();
  leftOut.clear();
}
