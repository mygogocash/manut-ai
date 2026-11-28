// The field of Settings' search (item 167i), at the head of Settings' list: one field over every page's rows. Paradev's has the
// same place (`SettingsSidebar.tsx`: a field at the top of its list, with a clear button once something is typed). The person's key
// for find (⌘F) goes to it while Settings is open (`app/shortcuts.ts`) and the field names it in its tooltip and
// `aria-keyshortcuts`, as every button that has a key does (item 167d); no caps sit in it, since the list is 196px wide and two caps
// would cut the placeholder. Esc clears what is typed and, when nothing is, gives the keyboard back. What is typed is forgotten when
// Settings is left.
import { useEffect, useRef, type KeyboardEvent } from "react";
import { keyedProps, useKeyShown } from "../../app/keyHints";
import { composing } from "../../lib/ime";
import { t } from "../../i18n";
import { Icon } from "../../ui/icons";
import { clearSettingsQuery, registerSettingsSearch, setSettingsQuery, useSettingsQuery } from "./state";

export function SearchField() {
  const query = useSettingsQuery();
  const input = useRef<HTMLInputElement>(null);
  const key = useKeyShown("find");
  useEffect(
    () =>
      registerSettingsSearch(() => {
        input.current?.focus();
        input.current?.select();
      }),
    [],
  );
  // Settings is being left: the next visit starts with every row
  useEffect(() => clearSettingsQuery, []);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // an input method's own Esc (it closes its candidate list) is not ours
    if (e.key !== "Escape" || composing(e)) return;
    if (query) clearSettingsQuery();
    else input.current?.blur();
    e.stopPropagation();
  };
  return (
    <div className="st-find" role="search" data-testid="settings-search-box">
      <Icon name="search" className="st-find-i" />
      <input
        ref={input}
        className="st-find-in"
        type="text"
        role="searchbox"
        placeholder={t("setfind.ph")}
        aria-label={t("setfind.ph")}
        {...keyedProps(t("setfind.ph"), key)}
        value={query}
        onChange={(e) => setSettingsQuery(e.target.value)}
        onKeyDown={onKeyDown}
        autoComplete="off"
        spellCheck={false}
        data-testid="settings-search"
      />
      {query && (
        <button
          type="button"
          className="st-find-x"
          aria-label={t("setfind.clearAria")}
          title={t("setfind.clearAria")}
          onClick={() => {
            clearSettingsQuery();
            input.current?.focus();
          }}
          data-testid="settings-search-clear"
        >
          <Icon name="x" />
        </button>
      )}
    </div>
  );
}
