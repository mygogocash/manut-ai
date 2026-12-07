// `./chat` in a bot's composer: a new chat under the bot, the rest of the message (if any) its first message.
// `./thread` is the command's old name (the owner, 6 Dec 2026, item 308b) and opens the same page; it is kept for a
// while so a typed habit keeps working, and it is always listed after the new name.
// Either counts only at the start of the box (after any blank space) and only as the whole word: alone or followed by
// whitespace. Anywhere else, `./chats`, `./chat.sh` and `./Chat` go out as typed, like any other `./name` or path. It
// is manut's own command, not a skill: skills are `$name`, so a skill named `chat` is `$chat` and never meets it. The
// token itself is never sent to the bot.

export const CHAT_CMD = "./chat";
/** The old name, listed after `CHAT_CMD` wherever commands are listed. Remove it with the owner's word. */
export const THREAD_CMD = "./thread";
/** Every name of the command, the current one first: the order the picker lists them in. */
export const CHAT_COMMANDS = [CHAT_CMD, THREAD_CMD] as const;

/** The command at the start of `text`: where the token sits and the first message after it (trimmed, "" for none). */
export function threadCommand(text: string): { start: number; end: number; first: string } | null {
  const m = /^(\s*)(\.\/(?:chat|thread))(?=\s|$)/.exec(text);
  if (!m) return null;
  const start = m[1].length;
  return { start, end: start + m[2].length, first: text.slice(m[0].length).trim() };
}

/** While the whole box is `./` and a beginning of a command name (`./`, `./c`, `./th`, `./thread`): what follows `./`,
 *  else null. The picker shows then; `./b`, `./chat x` or a path do not open it. */
export function threadFragment(text: string): string | null {
  const m = /^\s*\.\/([a-z]*)$/.exec(text);
  return m && commandsFor(m[1]).length ? m[1] : null;
}

/** The names that begin with `fragment` (what follows `./`), the current name before the old one. */
export function commandsFor(fragment: string): string[] {
  return CHAT_COMMANDS.filter((c) => c.slice(2).startsWith(fragment));
}

/** Whether `fragment` is a whole name already: Enter then sends it instead of completing it. */
export function isWholeCommand(fragment: string): boolean {
  return CHAT_COMMANDS.some((c) => c.slice(2) === fragment);
}
