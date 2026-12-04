// Continuing a chat brought over from ChatGPT (item 311). An imported chat is never sent to a model by being imported or read:
// only Continue with Manut carries it on, and even then it is put into Manut's chat box as words the person sees, and goes
// nowhere until they press Send, as anything else in that box (app/stash.ts `intoChat` does the same with a kept draft).
import { getDraft, MAX_DRAFT, setDraft } from "../app/drafts";
import { joinDraft } from "../app/stash";
import { t } from "../i18n";
import type { ImportedChat } from "./conversation";
import { CHATGPT } from "./history";

/** One message as a line of the carried text: who said it, and its words, with the names of any files. */
function line(m: ImportedChat["messages"][number]): string {
  const who = m.role === "user" ? t("gpt.you") : CHATGPT;
  const files = m.files?.length ? ` (${t("gpt.files", { list: m.files.join(", ") })})` : "";
  return `${who}: ${m.text}${files}`;
}

/** The words Continue puts in Manut's box: a line naming the chat, then its messages, the newest kept whole when they do not all
 *  fit in `room` characters (the older ones are left out, and a line says so). */
export function carryText(chat: Pick<ImportedChat, "title" | "messages">, room: number = MAX_DRAFT): string {
  const head = t("gpt.carry", { title: chat.title || t("thread.untitled") });
  const cut = t("gpt.carryCut");
  const lines = chat.messages.map(line);
  // The whole chat is tried first, so the room a left-out line would need is held back only when something really is left out.
  const whole = [head, ...lines].join("\n\n");
  if (whole.length <= room) return whole;
  // When even the name line, the left-out line and one character of a message do not fit, nothing is carried: a box that
  // is nearly full keeps what the person wrote, and the text handed back is always the text that is stored.
  if (head.length + 2 + cut.length + 2 + 2 > room) return "";
  const kept: string[] = [];
  let used = head.length + 2;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    const need = l.length + 2;
    if (used + need + cut.length + 2 > room) {
      if (!kept.length) kept.unshift(l.slice(0, Math.max(0, room - used - cut.length - 3)) + "…");
      return [head, cut, ...kept].join("\n\n");
    }
    kept.unshift(l);
    used += need;
  }
  return [head, ...kept].join("\n\n");
}

/** Puts the chat in `bot`'s box after whatever the box held, and opens that chat. Nothing is sent. */
export function continueWith(store: { dispatch(a: { type: "ui.draft"; bot: string; text: string }): void; actions: { selectBot(bot: string): Promise<void> } }, bot: string, chat: ImportedChat): void {
  const own = getDraft(bot);
  const text = joinDraft(own, carryText(chat, MAX_DRAFT - (own.trimEnd().length ? own.trimEnd().length + 2 : 0)));
  // Only when the box changed is it written and shown; and what is shown is what setDraft kept, never a longer text.
  if (text !== own.trimEnd()) {
    setDraft(bot, text);
    store.dispatch({ type: "ui.draft", bot, text: getDraft(bot) });
  }
  void store.actions.selectBot(bot);
}
