import type { WebAnswer, WebShop } from "./types";

/// A chat link's read in practice mode (item 331b): `GET /v1/web/chat/link` answered as the API answers it
/// (apps/api/src/web-session.ts, `chatByLink`) for the practice sign-in's two workspaces (practiceOwner.ts). The person owns
/// Northlight Studio, so its chat reads; they help at Noi Photography, and a helper reads no chat with Manut, so its chat answers
/// exactly as a chat that is not there does: 404 `chat_not_found`.

/// The practice chat the person can read, in the workspace they own.
export const PRACTICE_CHAT = { workspace: "shop_northlight", chat: "cht-mq3k9x2ab-7fd-1a2b3c4d" } as const;
/// A chat in the workspace where the person only helps: there, but not theirs to see.
export const PRACTICE_HELPED_CHAT = { workspace: "pilot:practice-khao-soi-nimman", chat: "cht-mq3k9x2ab-8ce-5e6f7a8b" } as const;

const MINUTE = 60_000;

/// One chat's read, as `GET /v1/chat/threads/{id}` answers it.
function chatRead(now: number): unknown {
  const at = (ago: number) => new Date(now - ago * MINUTE).toISOString();
  return {
    thread: { id: PRACTICE_CHAT.chat, title: "Ideas for the Songkran weekend", createdAt: at(50), updatedAt: at(46), messageCount: 2 },
    messages: [
      { id: "m1", from: "owner", text: "Ideas for the Songkran weekend? We open both days.", at: at(50) },
      { id: "m2", from: "buddy", text: "Three that fit a weekend you're open: a set of two drinks at a small discount, a photo " +
        "corner by the door, and a note on LINE the evening before saying what time you open. Want me to draft the LINE note?",
        at: at(46), stopReason: "end_turn" },
    ],
    next: null,
  };
}

/// The answer for a signed-in practice person in `shops` reading `shop`'s chat `thread`.
export function practiceChatByLink(shops: readonly WebShop[], shop: string, thread: string, now: number): WebAnswer {
  const owned = shops.some((one) => one.id === shop && one.role === "owner");
  if (owned && shop === PRACTICE_CHAT.workspace && thread === PRACTICE_CHAT.chat) return { status: 200, body: chatRead(now) };
  return { status: 404, body: { error: "chat_not_found" } };
}
