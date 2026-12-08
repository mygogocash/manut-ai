// Item 356: which of Buddy's chats the person confirmed Bypass for, on its card in the chat's own approval menu. The same memory
// as a lane's (sessions/skipAsk.ts, item 355), keyed by the workspace shown and the chat (the main chat's key, or a thread's), so
// the same chat key in another workspace asks again, with the same limit, `SKIP_CONFIRMED_MAX`. It is this page's only: a reload
// or a restart asks again, and a chat that comes back after a restart is in Ask anyway (runtime/mock/buddy.ts `KEPT_MODES`).
import { skipConfirmations, type SkipConfirmations } from "../../sessions/skipAsk";
import { BUDDY_BYPASS } from "../../runtime/mock/buddy";

/** The confirmations of this page, for every Buddy chat. */
export const buddySkips: SkipConfirmations = skipConfirmations();

/** Whether a pick of `approval` for chat `chat` in workspace `workspace` may go to the runtime now: anything but Bypass, and
 *  Bypass once its card was confirmed for this chat in this workspace. Every road that sets a Buddy chat's level (the box, Home's
 *  box handing its picks to a new thread) passes here (state/createStore.ts `setAgentBox`), so none of them skips the card. */
export const mayPick = (workspace: string | null, chat: string, approval: string | undefined, skips: SkipConfirmations = buddySkips): boolean =>
  approval !== BUDDY_BYPASS || skips.has(workspace, chat);
