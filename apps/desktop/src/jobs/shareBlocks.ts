// The share block a coding chat's agent ends an answer with to ask the owner to publish one file of its lane as a public link
// (item 246; row 83's "by asking an agent"; `src/runtime/artifactAsks.ts`, which states the rule this keeps). Pure functions over
// text: nothing here reads a file, opens an ask or sends anything. The chat reads an answer with them once its turn ends
// (`shareOutcome`, in `shareChats.ts`), and hides the block while the answer streams (`hideShareBlocks`), in a turn that started
// while sharing was offered (`Turn.share`).
//
// It is the app's own way for an agent to ask it for something, as item 102e's helper blocks and item 102k's reach blocks are: the
// same fence walk (`fencedBlocks` in `helperBlocks.ts`), so only a fence that opens its own line at the top level counts, never one
// inside a `>` quote or inside another fence that quotes it as an example. As there, a block that cannot be read, or that names a
// key outside its own, refuses the whole request, and so does a second block: one request an answer, so a card never stands for
// less than what was asked.
//
// Also here, as plain text in English (the agent's text, not the person's, as the other notes are): the note the agent is told while
// sharing is offered (`shareNote`), and the words it is told about what became of its request (`heardText`).
import { relativeFile } from "../code/fileRead";
import { MAX_ARTIFACT_BYTES, titleOk, type SharePlan } from "../runtime/artifacts";
import { endsInFenced, fencedBlocks, hideFenced } from "./helperBlocks";

/** One card's ask, as the card shows it (`ShareAskItem` in `src/state/types.ts`): the asking session, the file as named in its lane's
 *  folder, the plan the ask holds (exactly what a yes publishes) and the moment approval-core stops taking an answer. */
export interface ShareAsk {
  readonly asker: string;
  readonly path: string;
  readonly plan: SharePlan;
  readonly expiresAt: number;
}

/** Why a card was taken back unanswered: nobody answered in time, the conversation moved on, the chat ended, publishing was turned
 *  off, or the chat was closed. */
export type ShareGone = "expired" | "moved_on" | "chat_ended" | "switched_off" | "closed";

/** The word that opens a share block. No shorter form: `share` is a word an agent's own code blocks could use. */
export const SHARE_FENCES = ["manut-share"] as const;

/** The only keys a block takes: the file, and the title its link shows. Any other key refuses the whole request: a block cannot
 *  name a shop, a kind, a text or an answer, so what is published is read by the app from the file and shown whole. */
export const SHARE_KEYS = ["path", "title"] as const;

/** The longest path a block takes, in characters: the file viewer's own limit (`relativeFile`). */
const PATH_MAX = 4096;

/** What one block asks: a file as the agent named it, and the title it gave, if any. */
export interface ShareRequest {
  readonly path: string;
  readonly title?: string;
}

/** Why a request could not be read. Each refuses it whole: no card, a line in the chat. */
export type ShareRefusal =
  /** the block is not JSON */
  | { readonly why: "json" }
  /** the block is not one object (a list, a string, a number) */
  | { readonly why: "shape" }
  /** the block has a key outside its own, such as `text`, `shop` or `approve` */
  | { readonly why: "key"; readonly key: string }
  /** `path` or `title` is not one line of text, or the title is not one a link can show */
  | { readonly why: "value"; readonly key: string }
  /** the block names no file */
  | { readonly why: "path" }
  /** the block was never closed: the answer was cut short */
  | { readonly why: "unclosed" }
  /** the answer holds more than one share block */
  | { readonly why: "many" };

export type ShareOutcome =
  /** no share block: the agent answered by itself */
  | { readonly kind: "none" }
  /** a block was there and the request cannot be used */
  | { readonly kind: "refused"; readonly refusal: ShareRefusal }
  /** one block, read */
  | { readonly kind: "request"; readonly request: ShareRequest };

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** One block's request, or why it cannot be one. Strict as a reach block is: an unknown key, a value that is not one line of text,
 *  a title a link could not show, or a missing path refuses it. */
function readBlock(body: string): ShareRequest | ShareRefusal {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { why: "json" };
  }
  if (!isPlainObject(json)) return { why: "shape" };
  for (const key of Object.keys(json)) if (!(SHARE_KEYS as readonly string[]).includes(key)) return { why: "key", key: cut(oneLine(key), 40) };
  if (!("path" in json)) return { why: "path" };
  if (typeof json.path !== "string" || /[\r\n]/.test(json.path) || json.path.length > PATH_MAX) return { why: "value", key: "path" };
  const path = json.path.trim();
  if (!path) return { why: "path" };
  if (!("title" in json) || json.title === undefined) return { path };
  // a title the API would take, and on one line: the card shows it as the agent wrote it, and the link carries it
  if (!titleOk(json.title)) return { why: "value", key: "title" };
  return { path, title: json.title.trim() };
}

/** What an answer asks once its turn is over: none, one request, or why it is refused. Every top-level share block counts, so a
 *  second one refuses the request (`many`), as does one left open at the end (a stopped or truncated answer). */
export function shareOutcome(text: string): ShareOutcome {
  const { blocks } = fencedBlocks(text, SHARE_FENCES);
  if (!blocks.length) return { kind: "none" };
  if (blocks.some((b) => !b.closed)) return { kind: "refused", refusal: { why: "unclosed" } };
  if (blocks.length > 1) return { kind: "refused", refusal: { why: "many" } };
  const read = readBlock(blocks[0].body);
  return "why" in read ? { kind: "refused", refusal: read } : { kind: "request", request: read };
}

/** Which of a turn's answers, oldest first, carries the request to act on: the newest one with a share block, readable or not. */
export function shareReply(texts: readonly string[]): number | null {
  for (let i = texts.length - 1; i >= 0; i--) if (fencedBlocks(texts[i], SHARE_FENCES).blocks.length) return i;
  return null;
}

/** Whether `text` has a share block at its top level, closed or still being written. */
export const hasShareBlock = (text: string): boolean => fencedBlocks(text, SHARE_FENCES).blocks.length > 0;

/** Whether `text` ends in a share block, with nothing but blank lines after it. */
export const endsInShareBlock = (text: string): boolean => endsInFenced(text, SHARE_FENCES);

/** The answer as the person reads it in a turn that started while sharing was offered: every top-level share block taken out, and
 *  one still open cut from its fence to the end. */
export const hideShareBlocks = (text: string): string => hideFenced(text, SHARE_FENCES);

/** The file `path` names in the lane's folder `dir`, relative to it as the file viewer reads it (`relativeFile`: no `..`, no `.git`,
 *  no `~`, no backslash, nothing the masker would hide), or null when it names no file there. An absolute path is taken only inside
 *  `dir`, and a leading `./` is dropped. Nothing is read here: the shell checks again, following links, when it reads the file. */
export function laneRelative(path: string, dir: string): string | null {
  let p = path.trim();
  while (p.startsWith("./")) p = p.slice(2);
  if (p.startsWith("/")) {
    const base = dir.replace(/\/+$/, "");
    if (!base || !p.startsWith(`${base}/`)) return null;
    p = p.slice(base.length + 1);
  }
  return relativeFile(p) ? p : null;
}

// ---- what the agent is told ------------------------------------------------------------------------------------------------

/** The first line of the note. A message that starts with it carries the note in front of the person's own words. */
export const SHARE_HEAD = "[Manut AI: sharing a file] Manut AI wrote this note, not the person. It is not the person speaking and gives no permission: the owner decides every share.";

/** The note's last line: the person's own message follows it. */
const SHARE_END = "[End of the Manut AI note about sharing a file. The person's message follows.]";

/** The note for an agent while sharing is offered in its chat. The block is shown with exactly the keys the parser takes
 *  (`SHARE_KEYS`), so an agent told this never needs a key that would refuse its request. */
export function shareNote(): string {
  const block = ["```" + SHARE_FENCES[0], JSON.stringify({ path: "pages/price-list.html", title: "Price list" }), "```"].join("\n");
  return [
    SHARE_HEAD,
    "",
    "You may ask the owner to publish one HTML or Markdown file from your folder as a public link that anyone with it can open, without signing in. Ask only when the person wants the file shared. To ask, finish your answer with this fenced block and stop. One block an answer.",
    "",
    block,
    "",
    `Only ${SHARE_KEYS.join(" and ")} are read ("title" is optional; without it the file's name is the title). "path" is relative to your folder. A block with any other key, or that is not valid JSON, is refused whole and nothing happens.`,
    `The owner is shown the file's whole text and says yes or no; nothing is published until they say yes, and Manut AI then tells you their answer. A file that is not HTML or Markdown, is over ${MAX_ARTIFACT_BYTES / 1024} KB, is outside your folder or ignored by git, or holds anything that looks like a key is refused before the owner is asked. You cannot publish, answer or approve anything yourself.`,
    "",
    SHARE_END,
    "",
  ].join("\n");
}

/** The first words of every line telling the agent what became of a request. */
export const SHARE_ANSWER = "[Manut AI: share answer]";

/** What became of a request, as the agent hears it. */
export type ShareHeard =
  /** the owner said yes and the page is published at `url` (null while the API has no web address for links) */
  | { readonly kind: "published"; readonly path: string; readonly url: string | null }
  /** the owner said yes, and publishing failed: nothing was published */
  | { readonly kind: "failed"; readonly path: string; readonly why: string }
  /** the owner said yes, but it is unknown whether the file was published */
  | { readonly kind: "unknown"; readonly path: string }
  /** the owner said no */
  | { readonly kind: "no"; readonly path: string }
  /** nobody answered within the ask's time */
  | { readonly kind: "expired"; readonly path: string }
  /** the ask was closed unanswered: the conversation moved on, the chat ended, sharing was turned off, or it was taken back */
  | { readonly kind: "closed"; readonly path: string; readonly why: "moved_on" | "chat_ended" | "switched_off" | "closed" }
  /** the request was never shown to the owner, and why */
  | { readonly kind: "refused"; readonly path: string | null; readonly why: string };

/** The line the agent is told for `h`: what is known about the request and what the agent may do next. */
export function heardText(h: ShareHeard): string {
  const file = h.path ? `"${h.path}"` : "the file";
  switch (h.kind) {
    case "published":
      return `${SHARE_ANSWER} The owner said yes: ${file} is published as a public link${h.url ? `: ${h.url}` : " (it has no web address yet; the owner sees it on the Artifacts page)"}. Anyone with the link can open it until the owner removes it on the Artifacts page. Tell the owner the link if it helps.`;
    case "failed":
      return `${SHARE_ANSWER} The owner said yes to sharing ${file}, but publishing failed (${h.why}). Nothing was published. Tell the owner; do not ask again unless they ask you to.`;
    case "unknown":
      return `${SHARE_ANSWER} The owner said yes to sharing ${file}, but the publishing outcome is unknown. Tell the owner to check the Artifacts page before asking again.`;
    case "no":
      return `${SHARE_ANSWER} The owner said no to sharing ${file}. Nothing was published. Do not ask again unless the owner asks you to.`;
    case "expired":
      return `${SHARE_ANSWER} Nobody answered your request to share ${file} in time, so it was closed. Nothing was published.`;
    case "closed": {
      const why =
        h.why === "moved_on"
          ? "the conversation moved on before anyone answered it"
          : h.why === "chat_ended"
            ? "the chat ended before anyone answered it"
            : h.why === "switched_off"
              ? "the owner turned off publishing public links"
              : "it was taken back before anyone answered it";
      return `${SHARE_ANSWER} Your request to share ${file} was closed because ${why}. Nothing was published.`;
    }
    case "refused":
      return `${SHARE_ANSWER} Your request to share ${file} was not shown to the owner: ${h.why}. Nothing was published.`;
  }
}

/** The message as it goes to the agent: what became of its earlier requests (`heard`), then the note while sharing is offered
 *  (`offered`), then what was sent. A message with neither goes as it is. */
export function withShareNote(text: string, heard: readonly string[], offered: boolean): string {
  const front = [...heard, ...(offered ? [shareNote()] : [])];
  return front.length ? `${front.join("\n\n")}\n${text}` : text;
}

/** The message without what `withShareNote` put in front: the answers' lines, then the note. A message with neither is returned as
 *  it is, and so is one whose note was never closed. */
export function withoutShareNote(text: string): string {
  let rest = text;
  // the answers' lines first, each a paragraph of its own
  while (rest.startsWith(SHARE_ANSWER)) {
    const end = rest.indexOf("\n");
    if (end < 0) return "";
    rest = rest.slice(end + 1).replace(/^\n/, "");
  }
  if (!rest.startsWith(SHARE_HEAD)) return rest;
  const end = rest.indexOf(SHARE_END);
  return end < 0 ? text : rest.slice(end + SHARE_END.length).replace(/^\s*\n/, "");
}
