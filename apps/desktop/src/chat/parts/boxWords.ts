// Words handed to the box that is open for a chat (item 324). A send whose box went while it was on its way gives back the words of
// the files that Attach as file made, if it then fails. A box for that chat that opened again meanwhile read its draft before they
// were in it and does not read it again, and what it holds may be longer than a draft is (a paste past the limit is kept whole in
// a box, and cut to 20,000 characters in the draft), so the words are not written to the draft under it: they are handed to the box,
// which puts them in front of what it holds. With no box open the caller keeps them as the draft instead.
//
// A chat's key is the same in every workspace (a member's name, Manut's own chat), so the box open for a chat is open in one workspace
// (item 361, app/draftScope.ts), and words handed to the chat reach the boxes of that workspace only: a send that ends after a switch
// must not put its words into the other workspace's box. A caller names the chat by its plain key, as before, and may name the
// workspace as a trailing argument (a box names the one it was opened in, so what it hands on lands there however late it does); with
// none named, it is the workspace that is open now.
import { draftShop, isCodingKey, shopOf } from "../../app/draftScope";
import type { Stashed } from "../../app/stash";

type Take = (words: readonly string[]) => void;

/** A box open for a chat, with the workspace it was opened in ("" for none, which `shopOf` reads when something is handed: the first
 *  workspace learnt takes the box that was open before one was known) and what it does when something is handed to it. */
type Listener<F> = { readonly shop: string; readonly fn: F };

/** The boxes open for each chat, each with what it does when something is handed to it. */
function channel<F extends (arg: never) => void>() {
  const boxes = new Map<string, Set<Listener<F>>>();
  return {
    listen(key: string, fn: F, shop: string): () => void {
      const listener: Listener<F> = { shop, fn };
      const set = boxes.get(key) ?? new Set<Listener<F>>();
      set.add(listener);
      boxes.set(key, set);
      return () => {
        set.delete(listener);
        // an empty set must not keep the key alive
        if (set.size === 0 && boxes.get(key) === set) boxes.delete(key);
      };
    },
    hand(key: string, arg: Parameters<F>[0], shop?: string): boolean {
      const at = shopOf(shop);
      // a coding chat belongs to no workspace, so its box is the same one whichever is open (draftScope.ts `isCodingKey`); the boxes
      // are copied first, so one that is added while this goes on is not handed what is already being handed
      const taking = [...(boxes.get(key) ?? [])].filter((box) => isCodingKey(key) || shopOf(box.shop) === at);
      taking.forEach((box) => box.fn(arg));
      return taking.length > 0;
    },
  };
}

const words = channel<Take>();

/** The box of chat `key`, opened in workspace `shop` (the open one when none is named), takes words handed to it. Returns the way to
 *  stop, for an effect's cleanup. */
export function listenForWords(key: string, take: Take, shop: string = draftShop()): () => void {
  return words.listen(key, take, shop);
}

/** Hands `words` to the box open for chat `key` in workspace `shop` (the open one when none is named). False when there is none, and
 *  then nothing was taken. */
export function handWords(key: string, put: readonly string[], shop?: string): boolean {
  return words.hand(key, put, shop);
}

// A send that went after the box that began it had gone (Home opens the chat it starts, and the person may come back to Home before
// the send ends). A box for that chat that opened again meanwhile read its draft while the words were still in it, and does not read it
// again, so it would show the sent words, write them back as the draft at its next edit, and send them again at the next Enter. The
// send tells that box what it took and the draft revision its box left, and the reopened box strips the sent prefix across appends via
// draft lineage while keeping cleared, replaced, or identically retyped drafts whole (`Composer` `takeSpent`, `spend`): words typed after
// them stay. It takes them as whole words at the start only (app/drafts.ts `leftOfReopened`), so a message that merely begins with the
// same letters is not cut.
type SpentPayload = { readonly taken: string; readonly rev?: number; readonly adoptedOwn?: string };
type Spent = (taken: string, rev?: number, adoptedOwn?: string) => void;
const spent = channel<(payload: SpentPayload) => void>();

/** The box of chat `key`, opened in workspace `shop` (the open one when none is named), takes out of what it holds the words a send took,
 *  when that send ends after the box that began it has gone. */
export function listenForSpent(key: string, take: Spent, shop: string = draftShop()): () => void {
  return spent.listen(key, ({ taken, rev, adoptedOwn }) => take(taken, rev, adoptedOwn), shop);
}

/** Tells the box open for chat `key` in workspace `shop` (the open one when none is named) that a send took `taken` from draft revision
 *  `rev` (if known), optionally after adoption prepended `adoptedOwn`. False when no box is open, and then there is nothing to take them from. */
export function handSpent(key: string, taken: string, shop?: string, rev?: number, adoptedOwn?: string): boolean {
  return spent.hand(key, { taken, rev, adoptedOwn }, shop);
}

// A draft taken into a chat from Home's Drafts (app/stash.ts) hands its files to the chat's box, which reads them back from their saved
// copies. The box may go before the read ends (the person left the chat or switched workspace), and a box for that chat that opened again
// meanwhile found nothing to take, as the first had taken the draft: so the draft goes on to the box open for the chat now. With none
// open, the caller hands it back to be taken by the next box (stash.ts `handBack`).
type Drafted = (draft: Stashed) => void;
const drafted = channel<Drafted>();

/** The box of chat `key`, opened in workspace `shop` (the open one when none is named), takes a draft handed on to it. */
export function listenForDraft(key: string, take: Drafted, shop: string = draftShop()): () => void {
  return drafted.listen(key, take, shop);
}

/** Hands a taken draft on to the box open for chat `key` in workspace `shop` (the open one when none is named). False when there is none,
 *  and then nothing was taken. */
export function handDraft(key: string, draft: Stashed, shop?: string): boolean {
  return drafted.hand(key, draft, shop);
}

// The files of a send that did not go, after a switch of workspace took the box that began it (item 361) or when Try again
// puts a refused message's files back into the box (item 383c4a). The leave of a box that a switch made again hands on its
// unsent files, but not the ones a send has taken, which are the send's (Composer.tsx), so a send that then fails gives them
// back itself: to the box open for the chat in the workspace the send began in, which opened again meanwhile and found none,
// and which takes them as it takes files that are chosen or pasted. With none open, the caller keeps them for the next box to open
// (app/stash.ts `handLoose`).
type ReturnedPayload = { readonly files: readonly File[]; readonly focus: boolean };
type Returned = (files: readonly File[], focus: boolean) => void;
const returned = channel<(payload: ReturnedPayload) => void>();

/** The box of chat `key`, opened in workspace `shop` (the open one when none is named), takes the files of a send that did not go. */
export function listenForReturned(key: string, take: Returned, shop: string = draftShop()): () => void {
  return returned.listen(key, ({ files, focus }) => take(files, focus), shop);
}

/** Hands the files of a send that did not go to the box open for chat `key` in workspace `shop` (the open one when none is named).
 *  `focus`: true when the box should also take focus (for example, Try again on a files-only refused message). False when there is
 *  no open box, and then nothing was taken. */
export function handReturned(key: string, files: readonly File[], shop?: string, focus = false): boolean {
  return returned.hand(key, { files, focus }, shop);
}

// The box shows the handed words and what the person typed whole, but the draft it writes holds 20,000 characters, and what the person
// typed has its room first there, as it has when a box is left with a file unsent (app/drafts.ts `putWordsBack`): the words give way,
// not the person's. So the box remembers which words are in front of its text, and writes its draft from the two apart.

/** What the person typed after the handed `words`, when `all`, the box's text, still begins with them; null when it does not (they were
 *  edited, or the text is another's). The blank line the box put between them (`takeWords`: two line breaks) is not something the
 *  person typed, so it goes, or what is left of it if they took one out. Every other space and line break is theirs and stays: a
 *  list they indented keeps its indents. */
export function typedAfter(words: string, all: string): string | null {
  if (!words || !all.startsWith(words)) return null;
  return all.slice(words.length).replace(/^\n{1,2}/, "");
}

/** The words in front of a box's text once `put` goes in front of `held`: words handed before, if `held` still begins with them, are
 *  behind these and still in front of what was typed. */
export function frontAfter(front: string, held: string, put: string): string {
  return typedAfter(front, held) === null ? put : `${put}\n\n${front}`;
}

/** The words behind the files Attach as file made (the box's map of a file's id to its words), once the files `gone` have left the box
 *  for good: a send took them, or Set aside saved them. Their entries go, so a large paste is not held in memory by a box that stays open
 *  after it. Every other entry stays: a file still in the box, or one whose send may yet fail, is given its words back from it. */
export function releaseWords(made: Map<string, string>, gone: Iterable<string>): void {
  for (const id of gone) made.delete(id);
}

/** What a box that is left puts back as its chat's draft: the words in front of its text, if there are any (`front`, while `all` begins
 *  with them), before the words of the files it still holds, all of them before what the person typed. */
export function leaveWords(front: string, all: string, files: readonly string[]): { words: readonly string[]; typed: string } {
  const typed = typedAfter(front, all);
  return typed === null ? { words: files, typed: all } : { words: [front, ...files], typed };
}
