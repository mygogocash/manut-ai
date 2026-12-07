/// A link to one chat (item 331b, docs/decisions/331b-chat-link.md): the workspace's id and the chat's id, and nothing else.
/// It grants nothing, so it carries no token or secret, and nothing about the chat (no title, no names): whoever opens it
/// must be signed in and allowed to read that chat, which the API checks exactly as it checks reading the chat
/// (`GET /v1/web/chat/link`). Three addresses are made from the same two ids:
///
/// - `/open/chat/<workspace>/<chat>`, the hand-off page a copied link opens (OpenPage.tsx);
/// - `manut://chat/<workspace>/<chat>`, which the hand-off page tries first, and which the desktop app takes
///   (apps/desktop/src-tauri/src/chat_link.rs checks exactly these shapes);
/// - `/app/chat/<workspace>/<chat>`, the chat in the owner's web app, where "Use the browser instead" goes.
///
/// Both ids are held to shapes that need no escaping in a path, so a link reads the same everywhere it is pasted.

/// A workspace id as the API makes one (`pilot:<uuid>`, or an older workspace's id): a letter or digit, then letters, digits,
/// `.`, `_`, `:` and `-`, at most 128 in all. No `/`, `?`, `#` or `%` can be in one, so it is one path segment as written.
const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/// A chat id exactly as the API makes one (apps/api/src/chat-store.ts, `THREAD_ID`).
const CHAT_ID = /^cht-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;

export type ChatRef = { workspace: string; chat: string };

/// Whether `workspace` and `chat` are ids a chat link may carry.
export function isChatRef(workspace: string, chat: string): boolean {
  return WORKSPACE_ID.test(workspace) && CHAT_ID.test(chat);
}

/// The path of the hand-off page for a chat.
export function openPath(ref: ChatRef): string {
  return `/open/chat/${ref.workspace}/${ref.chat}`;
}

/// The desktop app's link for a chat, which the hand-off page tries first.
export function desktopLink(ref: ChatRef): string {
  return `manut://chat/${ref.workspace}/${ref.chat}`;
}

/// The chat in the owner's web app.
export function appPath(ref: ChatRef): string {
  return `/app/chat/${ref.workspace}/${ref.chat}`;
}

/// The chat a path names, when it is exactly `<prefix>/<workspace>/<chat>` (one trailing slash allowed) with ids of the
/// shapes above, else null. Nothing is decoded: an id with an escape in it is no id of these shapes.
function refAfter(prefix: string, pathname: string): ChatRef | null {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).replace(/\/$/, "");
  const parts = rest.split("/");
  if (parts.length !== 2) return null;
  const [workspace, chat] = parts as [string, string];
  return isChatRef(workspace, chat) ? { workspace, chat } : null;
}

/// The chat a hand-off path (`/open/chat/<workspace>/<chat>`) names, or null.
export function openRefOf(pathname: string): ChatRef | null {
  return refAfter("/open/chat/", pathname);
}

/// The chat a web app path (`/app/chat/<workspace>/<chat>`) names, or null.
export function appRefOf(pathname: string): ChatRef | null {
  return refAfter("/app/chat/", pathname);
}

/// Whether a web app path is under `/app/chat/` at all: such a path that names no chat (a malformed link) shows the one
/// "doesn't exist or you can't see it" card, like a chat that is not there.
export function isAppChatPath(pathname: string): boolean {
  return pathname.startsWith("/app/chat/");
}
