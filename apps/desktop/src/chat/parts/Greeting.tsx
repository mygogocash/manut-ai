import type { Bot } from "../../lib/protocol";
import { getStore } from "../../state/store";
import { Avatar } from "../../ui/Avatar";
import { t, type Key } from "../../i18n";

/** What an empty member chat offers as a first message, in the order shown: three plain asks that fit any member. */
export const GREETING_STARTERS: readonly Key[] = ["tl.greet.1", "tl.greet.2", "tl.greet.3"];

/** The empty chat's welcome (item 306): the member's face, name and role, and three starter prompts like Home's chips. A
 *  starter puts its words in this chat's box for the person to edit and send (the same `ui.draft` Home's chips use); nothing
 *  is sent by the press, so the safety rule about what goes out is untouched. */
export function Greeting({ bot }: { bot: Bot }) {
  return (
    <div className="greet" data-testid="chat-greeting">
      <Avatar bot={bot.name} size={56} />
      <h2 className="greet-name">{bot.display_name}</h2>
      {bot.description && <p className="greet-role">{bot.description}</p>}
      <p className="greet-hi">{t("tl.sayHi", { bot: bot.display_name })}</p>
      <div className="greet-chips" role="group" aria-label={t("tl.greet.label")}>
        {GREETING_STARTERS.map((k) => (
          <button
            key={k}
            type="button"
            className="greet-chip"
            data-testid="chat-greeting-starter"
            onClick={() => getStore().dispatch({ type: "ui.draft", bot: bot.name, text: t(k) })}
          >
            {t(k)}
          </button>
        ))}
      </div>
    </div>
  );
}
