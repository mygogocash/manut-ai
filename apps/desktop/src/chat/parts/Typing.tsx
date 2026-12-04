import type { ReactNode } from "react";
import type { Chat } from "../../state/store";
import { answerSoFar, askOpen } from "../../state/store";
import { Avatar, LiveRing, StatusCapsule, WaitingFace, type CapsuleState } from "../../ui";
import { BUDDY } from "../../ui/face";
import { chatTarget } from "../../state/store";
import { t } from "../../i18n";
import { ANSWER_FACE } from "./faceSize";

/** True while the bot works on an answer and nothing of it shows yet: a turn is running, no line of the answer
 *  shows, no answer of this turn landed, and the bot is not waiting on the person (an open card says that instead).
 *  Tool steps do not end it: the dots stay, the activity line under them, until the answer starts, so the person
 *  always sees the bot is still writing (owner's ask, messenger style). */
export function awaitingFirstToken(chat: Chat | undefined): boolean {
  const t = chat?.turn;
  // text being written ends the typing bubble only once a whole line of it can show (answerSoFar)
  if (!t || answerSoFar(t)) return false;
  const since = t.startedAt / 1000;
  for (const i of chat.items) {
    if (i.kind === "assistant" && i.ts >= since) return false;
    if ((i.kind === "approval" || i.kind === "clarify") && askOpen(chat.items, i)) return false;
  }
  return true;
}

/** True while the person's newest message is on its way to a runtime that answers it before its request ends (`answersOnSend`:
 *  Connected's chat), so the member is writing though no turn says so: the message is the last thing in the chat, it went from
 *  this app in this run (a message read back from history is never on its way), and it is not read, refused or held. It ends
 *  with the answer's turn, or with a refusal, which marks the message not sent: no turn started, so nothing failed. */
export function answeringOnSend(chat: Chat | undefined): boolean {
  if (!chat || chat.turn) return false;
  const last = chat.items[chat.items.length - 1];
  return !!last && last.kind === "user" && last.id.startsWith("local-") && last.readAt === undefined && !last.error && !last.held;
}

/** The bot's face in the live ring, at the answers' size (faceSize.ts; `face`: a SESSIONS chat's agent mark instead of the picture). One of
 *  these sits in the live run while the bot works: beside the typing bubble, then the activity line, then the
 *  streaming answer (liveFaceRow).
 *
 *  `waiting` (item 167b): the turn waits on a card of its own, so nothing is being worked on and no ring turns; the face wears its
 *  waiting look instead (ui/Avatar.tsx `WaitingFace`). Buddy's blue face has no frame to wear, as the boards draw it, so it stays plain:
 *  the words Needs you beside it say what it waits for. */
export function LiveFace({ bot, face, testId = "face-ring", waiting = false }: { bot: string; face?: ReactNode; testId?: string; waiting?: boolean }) {
  const node = face ?? <Avatar bot={bot} size={ANSWER_FACE} className="msg-face" />;
  if (waiting) return !face && chatTarget(bot).bot === BUDDY ? <span data-testid="face-waiting">{node}</span> : <WaitingFace size={ANSWER_FACE}>{node}</WaitingFace>;
  return (
    <LiveRing on size={ANSWER_FACE} gap={3} testId={testId} seed={bot}>
      {node}
    </LiveRing>
  );
}

/** The bot's face with the live ring and the status capsule beside it, until the answer starts (item 168: the capsule is what the three
 *  typing dots were, and says what the bot is doing: Thinking until a step says otherwise); the live activity line, when there is one,
 *  sits under it. The face and a 10px gap: the same column as the face beside bot bubbles.
 *
 *  The capsule is the row's one status region, so a screen reader hears "Kami is writing. Thinking…" once and then each new word
 *  alone (the row used to carry the `aria-label` of the dots, which would have said the same twice). */
export function TypingRow({ bot, name, face, capsule = "thinking" }: { bot: string; name: string; face?: ReactNode; capsule?: CapsuleState }) {
  return (
    <div className="msg a typing" data-testid="typing">
      <LiveFace bot={bot} face={face} testId="typing-ring" />
      <div className="b" data-testid="typing-bubble">
        <StatusCapsule state={capsule} lead={t("ty.writing", { name })} testId="typing-capsule" />
      </div>
    </div>
  );
}
