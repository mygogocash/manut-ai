// Words alone from a chat's box, in the workspace the box was opened in (item 375).
import type { Actions } from "../../state/createStore";

/** Sends words alone from a member's or a thread's box (Chat.tsx, ThreadChat.tsx) only while the workspace the box was opened in (`shop`,
 *  the Composer's `home`) is the one shown. `chat.send` names no workspace, and the runtime takes it for the one it shows when it arrives,
 *  so words typed in one workspace's chat while a switch is on its way, or once another is shown, would reach the member of the same name
 *  there. Those are refused: the promise that rejects with the reason keeps them in their box, which shows it (Composer.tsx `onSend`), and
 *  `go` is not called. Words that may go are handed to `go`, and nothing is returned, so the box clears at once as it always did. */
export function sendWords(s: Pick<Actions, "sendRefusal">, shop: string | undefined, go: () => void): Promise<never> | undefined {
  const refused = s.sendRefusal(shop);
  if (refused) return Promise.reject(refused);
  go();
  return undefined;
}
