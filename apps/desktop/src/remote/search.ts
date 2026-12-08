// A paired phone's `search` (item 348b; docs/remote-access.md, "Search"): the words it asks for, found in this Mac's chats
// as the phone may already read them, and answered once. serve.ts calls this only after the phone's level was checked (Watch,
// as `open`, with no passkey) by the page's table and by the shell's gate.
//
// What is read is what `open` would show the same phone, built by the very functions that build its view (project.ts
// `searchTexts`): each chat's masked title, the messages its view carries, and the asks its view carries as their cards show
// them. So a search finds nothing the phone could not read by opening each chat in turn, and its snippets go through the
// app's one masker (`@manut/mask-secrets`, through lib/secrets.ts) before the match is looked for and again once cut.
//
// The words are never logged, stored or put in any record: they live in this call's arguments and its answer, and nothing
// here writes to the journal, the projector, a phone's record or the console. The rule of matching, the order (waiting asks
// first, then newest first) and the bounds on one search are `@manut/machine-client`'s `searchChats`, shared with Practice
// mode's pretend Mac.
import { readLimit, readQuery, readScope, searchChats } from "@manut/machine-client";
import { maskSecrets } from "../lib/secrets";
import { searchTexts } from "./project";
import type { ChatSources } from "./serve";

/** The fields a `search` may carry besides `t` and `id`. */
const FIELDS = ["t", "id", "q", "limit", "scope"];

/** The answer to one `search` request: `found` with its hits and whether it stopped early, or the word for a malformed one.
 *  `now` is the Mac's clock in milliseconds, which bounds the search's time. */
export function answerSearch(chats: ChatSources, request: Readonly<Record<string, unknown>>, now: () => number): { hits: unknown[]; partial: boolean } | "malformed" {
  if (Object.keys(request).some((key) => !FIELDS.includes(key))) return "malformed";
  const q = readQuery(request.q);
  const limit = readLimit(request.limit);
  const scope = readScope(request.scope);
  if (q === null || limit === null || scope === null) return "malformed";
  const found = searchChats(chats.list().map((source) => ({ chat: source.key, texts: searchTexts(source) })), q, { limit, scope, now, mask: maskSecrets });
  return { hits: [...found.hits], partial: found.partial };
}
