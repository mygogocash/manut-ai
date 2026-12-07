// A link to one chat (item 331b, docs/decisions/331b-chat-link.md): the workspace's id and the chat's id, and nothing else.
// It grants nothing, so it carries no token or secret, and nothing about the chat (no title, no names): whoever opens it must
// be signed in and allowed to read that chat, which the API checks as it checks any chat read. Only a chat the workspace keeps
// (a conversation with Manut on the API) has one; a chat that lives on one Mac, a terminal and a local file have none, and a
// terminal keeps its own `manut://terminal/<id>` (sessions/termLink.ts).
//
// The link a person copies is the web app's hand-off page, `<origin>/open/chat/<workspace>/<chat>` (apps/web/src/open), which
// tries `manut://chat/<workspace>/<chat>` (taken by src-tauri/src/chat_link.rs, which checks exactly these shapes) and offers
// the browser. These helpers are pure: no store, no clipboard.

/** A workspace id a link may carry: a letter or digit, then letters, digits, `.`, `_`, `:` and `-`, 1 to 128 in all. */
const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** A chat id exactly as the API makes one (apps/api/src/chat-store.ts, `THREAD_ID`). */
const CHAT_ID = /^cht-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;
const DESKTOP = /^manut:\/\/chat\/([^/]+)\/([^/]+)\/?$/;

export interface ChatLinkRef {
  workspace: string;
  chat: string;
}

/** Whether a value is a chat link's two ids, of the shapes above. */
export function isChatLinkRef(v: unknown): v is ChatLinkRef {
  if (typeof v !== "object" || v === null) return false;
  const { workspace, chat } = v as Record<string, unknown>;
  return typeof workspace === "string" && typeof chat === "string" && WORKSPACE_ID.test(workspace) && CHAT_ID.test(chat);
}

/** The link a person copies: the web app's hand-off page at `origin` (the API's own, which serves the web app), or null when
 *  either id is not of its shape or the origin is not an http(s) address. */
export function chatLinkUrl(origin: string, ref: ChatLinkRef): string | null {
  if (!isChatLinkRef(ref)) return null;
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") return null;
  return `${base.origin}/open/chat/${ref.workspace}/${ref.chat}`;
}

/** The chat in the owner's web app at `origin`, where "Open in the browser" goes, or null as `chatLinkUrl` is. */
export function chatAppUrl(origin: string, ref: ChatLinkRef): string | null {
  const link = chatLinkUrl(origin, ref);
  return link === null ? null : link.replace("/open/chat/", "/app/chat/");
}

/** The chat in `manut://chat/<workspace>/<chat>` (one trailing slash allowed, nothing else around it), else null. */
export function parseChatLink(url: string | null | undefined): ChatLinkRef | null {
  if (typeof url !== "string") return null;
  const m = DESKTOP.exec(url.trim());
  if (!m) return null;
  const ref = { workspace: m[1]!, chat: m[2]! };
  return isChatLinkRef(ref) ? ref : null;
}
