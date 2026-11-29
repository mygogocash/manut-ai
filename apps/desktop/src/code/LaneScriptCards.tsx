import { t } from "../i18n";
import { maskSecrets, revealHidden } from "../lib/secrets";
import { answerScriptCard, dismissScriptCard, useScriptCards, type ScriptCard } from "./laneScripts";
import "./laneScripts.css";

const shown = (text: string) => revealHidden(maskSecrets(text));

export function LaneScriptCardsView({ cards, onAnswer, onDismiss }: { cards: readonly ScriptCard[]; onAnswer: (id: number, yes: boolean) => void; onDismiss: (id: number) => void }) {
  if (!cards.length) return null;
  return <div className="lane-script-cards" data-testid="lane-script-cards">{cards.map((c) => <section key={c.id} className="lane-script-card" role="region" aria-labelledby={`lane-script-${c.id}`} data-testid="lane-script-card" data-kind={c.kind} data-phase={c.phase}>
    <b id={`lane-script-${c.id}`}>{t(`lane.scripts.${c.kind}`)}</b>
    <p className="mono">{shown(c.worktree)}</p>
    {c.source && <p className="mut">{shown(c.source)}</p>}
    {c.list && <><p>{t("lane.scripts.exact")}</p><ol>{c.list.commands.map((cmd, i) => <li key={i}><pre data-testid="lane-script-command">{shown(cmd)}</pre></li>)}</ol></>}
    {c.list?.refused && <p role="alert">{t("lane.scripts.refused", { agent: c.list.refused })}</p>}
    {c.phase === "unreadable" && <p role="alert">{t("lane.scripts.unreadable")}</p>}
    {c.phase === "waiting" && <div className="lane-script-row">
      <button type="button" className="st-btn" data-testid="lane-script-no" onClick={() => onAnswer(c.id, false)}>{t(c.kind === "teardown" ? "lane.scripts.skip" : "lane.scripts.notNow")}</button>
      {!c.list?.refused && <button type="button" className="st-btn dark" data-testid="lane-script-allow" onClick={() => onAnswer(c.id, true)}>{t("lane.scripts.allow")}</button>}
    </div>}
    {c.phase === "running" && <p role="status">{t("lane.scripts.running")}</p>}
    {c.output && <pre role="log" aria-label={t("lane.scripts.output")} data-testid="lane-script-output">{revealHidden(c.output)}</pre>}
    {c.result && <p role="status">{c.result.timed_out ? t("lane.scripts.timeout") : c.result.code === 0 ? t("lane.scripts.finished") : t("lane.scripts.failed", { code: c.result.code ?? "?" })}</p>}
    {c.error && <p role="alert">{t("lane.scripts.error", { reason: shown(c.error) })}</p>}
    {c.phase !== "waiting" && c.phase !== "running" && <div className="lane-script-row"><button type="button" className="st-btn" data-testid="lane-script-close" onClick={() => onDismiss(c.id)}>{t("lane.scripts.close")}</button></div>}
  </section>)}</div>;
}

export function LaneScriptCards() { return <LaneScriptCardsView cards={useScriptCards()} onAnswer={answerScriptCard} onDismiss={dismissScriptCard} />; }
