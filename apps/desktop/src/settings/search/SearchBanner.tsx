// What the search found, over the page it opened on (item 167i), as Paradev's `SearchResultsBanner` says it (how many, for what,
// and a way to clear it) in this app's words: "3 results for “font”" with Clear, or that nothing matches.
import { t } from "../../i18n";
import { clearSettingsQuery } from "./state";

export function SearchBanner({ query, total }: { query: string; total: number }) {
  const q = query.trim();
  return (
    <div className="st-found" role="status" data-testid="settings-found" data-total={total}>
      <span className="st-found-n" data-testid="settings-found-text">
        {total === 0 ? t("setfind.none", { q }) : total === 1 ? t("setfind.one", { q }) : t("setfind.many", { n: total, q })}
      </span>
      <button type="button" className="st-btn" onClick={clearSettingsQuery} data-testid="settings-found-clear">
        {t("setfind.clear")}
      </button>
    </div>
  );
}
