import { changes } from "../lib/changes";
import { cutDraft, DRAFT_CAP } from "./draftCut";
// Unsent composer text per chat (a bot's name, or a SESSIONS chat's key). The composer reads its chat's draft
// when it mounts and writes every change here; the resume snapshot (resume.ts) saves the map, so a draft
// survives switching chats, a reload, a quit and an update restart.
const MAX_LEN = DRAFT_CAP;
/** The most a draft holds, in characters: what a second window's box allows too, so it never types what main would cut. */
export const MAX_DRAFT = MAX_LEN;

const drafts = new Map<string, string>();
const fns = changes();

export function getDraft(key: string): string {
  return drafts.get(key) ?? "";
}

export function setDraft(key: string, text: string): void {
  const t = cutDraft(text);
  if ((drafts.get(key) ?? "") === t) return;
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

/** The draft a chat is left with when the words of files made by Attach as file are put back (item 324): those words first, then what
 *  the person typed after them. A draft holds MAX_LEN characters and each such file is past that alone, so the cap has to cut the
 *  files' tail and never the person's own words: those take their room first, and the files' words fill what is left. */
export function draftWithWords(kept: readonly string[], typed: string): string {
  const own = typed.trim() ? typed : "";
  const room = own ? Math.max(0, MAX_LEN - own.length - 2) : MAX_LEN;
  // the cut is by UTF-16 units, so it must not leave the first half of a pair at the end of the files' words
  const head = kept.join("\n\n").slice(0, room).replace(/[\uD800-\uDBFF]$/, "");
  return [head, own].filter((words) => words.trim()).join("\n\n");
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
}
