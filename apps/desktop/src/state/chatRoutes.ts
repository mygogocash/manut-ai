// Where a chat that is not a bot's main chat sends the person's answers, and how its key reads. Split out of
// store.ts (item 125d). The routes are one Map for the whole app: this module holds it, and every reader imports
// it from here.
import type { ApprovalChoice, ClarifyAnswers } from "../lib/protocol";
import { memberName } from "../lib/lead";
import type { AppState } from "./types";

// ---- chats that are not a bot's main chat ------------------------------------------------------
//
// SESSIONS chats reuse this reducer and the bot chat's timeline, cards and composer under their own key:
// `fold:<bot>:<id>` for a Hermes chat in a folder (bridge `folder.open`, events tagged `session`) and
// `agent:<id>` for a Claude Code / Codex / pi chat run by the desktop shell. A route says where the
// person's answers go.

export interface ChatRoute {
  send(text: string): Promise<void>;
  interrupt(): Promise<void>;
  /** Stops the turn the session core numbered `turn` and no other (item 221f): a lane's own window's Stop names it. Only a chat the core
   *  numbers turns for has it. */
  stopTurn?(turn: number): Promise<"stopped" | "ended" | "not_running">;
  /** `by`: who decided when it was not the person at this Mac (a paired phone's device id), for the record that settles it. */
  approve(requestId: string, choice: ApprovalChoice, by?: string, askGen?: number): Promise<void>;
  /** `askGen` (approve and clarify): the core's stamp on the ask the answering surface showed, never one read from the store later. */
  /** A text answer, or (Hermes folder chats) an interview's answers per question id. */
  clarify(requestId: string, answer: string | ClarifyAnswers, askGen?: number): Promise<void>;
  /** Name for notifications. */
  label: string;
  /** Show this chat (a notification was clicked). */
  open(): void;
}

const chatRoutes = new Map<string, ChatRoute>();
/** Register (or with null, remove) where chat `key`'s answers go. */
export function setChatRoute(key: string, route: ChatRoute | null): void {
  if (route) chatRoutes.set(key, route);
  else chatRoutes.delete(key);
}
export const chatRoute = (key: string): ChatRoute | undefined => chatRoutes.get(key);
// The keys' own rules are in `chatKeys.ts` (item 221b), which the reducer imports without the route map; read here as before.
export { folderKey, isSessionChat } from "./chatKeys";

/** Who an ask comes from, as the Needs-you list names it: the bot's name, or for a SESSIONS chat its route's
 *  label (the session's folder and agent, "web-app · Claude Code"). Beside the routes it reads (item 221b moved it from
 *  `selectors.ts`, so the reducer, which reads selectors, never reaches the route map). */
export function askFrom(state: AppState, key: string): string {
  return chatRoute(key)?.label ?? memberName(state.bots, key);
}
/** Where a Hermes chat's words go on the bridge: a bot's main chat (`<bot>`) or its folder chat / thread
 *  (`fold:<bot>:<session>`, the bridge's `session=`). The steer queue sends, steers and stops through this. */
export function chatTarget(key: string): { bot: string; session?: string } {
  if (!key.startsWith("fold:")) return { bot: key };
  const rest = key.slice(5);
  const at = rest.indexOf(":");
  return { bot: rest.slice(0, at), session: rest.slice(at + 1) };
}
