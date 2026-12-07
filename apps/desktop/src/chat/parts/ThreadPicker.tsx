import type { Ref } from "react";
import { t } from "../../i18n";
import { NewThreadIcon } from "../../threads/NewThreadIcon";
import { CHAT_CMD } from "./threadCommand";

/** The `./` picker of a bot's composer: the built-in rows for `commands` (the names that fit what is typed, `./chat`
 *  before its old name `./thread`), each a new chat with this bot. Skills are `$name` and never listed here, so a skill
 *  named `chat` neither shadows nor repeats them. The first row is the one Enter or Tab takes. Keys stay in the textarea. */
export function ThreadPicker({ bot, commands, onPick, popRef }: { bot: string; commands: string[]; onPick: (command: string) => void; popRef: Ref<HTMLDivElement> }) {
  return (
    <div className="sk-pop" ref={popRef} role="listbox" aria-label={t("thread.cmdList")} data-testid="thread-picker">
      {commands.map((cmd, i) => (
        <div
          key={cmd}
          role="option"
          aria-selected={i === 0}
          className={`sk-row sk-thread${i === 0 ? " on" : ""}`}
          data-testid="thread-option"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(cmd)}
        >
          <NewThreadIcon />
          <code className="sk-pill">{cmd}</code>
          <span className="sk-d">{cmd === CHAT_CMD ? t("thread.cmdHint", { name: bot }) : t("thread.cmdOld", { name: CHAT_CMD })}</span>
        </div>
      ))}
    </div>
  );
}
