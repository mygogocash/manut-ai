// The mandatory ask-first safety overview shown during first-run setup before a person starts their first real job
// (U2 FirstSafe). It spells out the four kinds of action that never run silently: sending messages to others, posting
// publicly, paying or refunding money, and deleting things. Purely declarative, with no skip or bypass control so the
// app's one approval promise stays clear from the first session.
import { t, type Key } from "../i18n";
import { Icon, type IconName } from "../ui/icons";

interface SafeRule {
  readonly id: "msg" | "post" | "pay" | "del";
  readonly icon: IconName;
  readonly tone: "mali" | "ploy" | "arm" | "rose";
  readonly title: Key;
  readonly line: Key;
}

const SAFE_RULES: readonly SafeRule[] = [
  { id: "msg", icon: "message", tone: "mali", title: "onb.safe.msgTitle", line: "onb.safe.msgLine" },
  { id: "post", icon: "sparkle", tone: "ploy", title: "onb.safe.postTitle", line: "onb.safe.postLine" },
  { id: "pay", icon: "banknote", tone: "arm", title: "onb.safe.payTitle", line: "onb.safe.payLine" },
  { id: "del", icon: "trash", tone: "rose", title: "onb.safe.delTitle", line: "onb.safe.delLine" },
];

/** Ask-first safety promise card shown before completing onboarding into the first real workspace session. */
export function FirstSafeCard() {
  return (
    <section className="frun-safe" aria-labelledby="frun-safe-h" data-testid="frun-safe">
      <h2 id="frun-safe-h" className="frun-safe-h">
        {t("onb.safe.title")}
      </h2>
      <ul className="frun-safe-list">
        {SAFE_RULES.map((rule) => (
          <li key={rule.id} className="frun-safe-row" data-testid={`frun-safe-${rule.id}`}>
            <span className={`frun-safe-sq frun-safe-${rule.tone}`} aria-hidden="true">
              <Icon name={rule.icon} size={18} />
            </span>
            <span className="frun-safe-copy">
              <strong className="frun-safe-title">{t(rule.title)}</strong>
              <span className="frun-safe-line">{t(rule.line)}</span>
            </span>
            <span className="frun-safe-tag">{t("onb.safe.askTag")}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
