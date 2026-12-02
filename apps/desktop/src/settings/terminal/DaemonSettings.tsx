// Settings > Terminal > "Terminals that keep running" (item 153f): the switch for the terminal helper, what a quit does with what it
// keeps, how it stands (its version and how many programs it keeps) and Stop everything. Nothing here is drawn where the shell says
// nothing of a helper (an older shell, a plain browser), and with the switch off Settings says terminals end when Manut AI quits,
// as they always did. Turning the switch off ends nothing. Stop everything opens a card that names how many programs it would
// end, and only the card's Stop asks the shell (rule S9).
import { useEffect, useState } from "react";
import { t } from "../../i18n";
import { Modes } from "../../ui/Modes";
import { getHost } from "../../sessions/host";
import { DAEMON_QUITS, type DaemonQuit } from "../../sessions/term/daemon";
import { useDaemon } from "../../sessions/term/daemonFeed";
import { StopEverythingCard } from "../../sessions/term/DaemonCards";
import { programsWords } from "../../sessions/term/daemonWords";
import { askToStop, confirmStop, type StopSaid } from "../../sessions/term/stopFlow";
import { Row } from "../DevRow";

const QUIT_WORDS = { ask: "daemon.quit.opt.ask", keep: "daemon.quit.opt.keep", stop: "daemon.quit.opt.stop" } as const;
const STATE_WORDS = { off: "daemon.state.off", unavailable: "daemon.state.unavailable", not_running: "daemon.state.notRunning", running: "daemon.state.running" } as const;

export function DaemonSettings() {
  const { feed, state } = useDaemon(getHost());
  // asked as the page opens, and again after each press here
  useEffect(() => void feed.refresh(), [feed]);
  const [card, setCard] = useState<number | null>(null);
  const [said, setSaid] = useState<StopSaid | null>(null);
  const [busy, setBusy] = useState(false);
  const s = state.status;
  if (!s) return null;
  const available = s.state !== "unavailable";
  const stop = async () => {
    // the number the card named is the number the shell is asked to stop: if another runs by then, nothing is stopped
    const n = card;
    setCard(null);
    if (n === null) return;
    setBusy(true);
    setSaid(await confirmStop(feed, n));
    setBusy(false);
  };
  // the card is opened with a fresh count, never with the one drawn a moment ago; the button itself stops nothing
  const ask = async () => {
    setSaid(null);
    const next = await askToStop(feed);
    setCard(next.card);
    setSaid(next.said);
  };
  const keeps = s.enabled && s.state === "running" ? programsWords(s.sessions) : null;
  return (
    <>
      <div className="st-gh" data-testid="daemon-settings">
        {t("daemon.set.title")}
      </div>
      <div className="st-grp">
        {available ? (
          <>
            <Row title={t("daemon.set.on")} hints={[t("daemon.set.onHint"), s.enabled ? t("daemon.set.offNote") : null]} testId="daemon-switch-row">
              <Modes
                label={t("daemon.set.on")}
                value={s.enabled ? "on" : "off"}
                options={[
                  { value: "on", label: t("set.on") },
                  { value: "off", label: t("set.off") },
                ]}
                onChange={(v) => void feed.set({ on: v === "on" })}
                testId="daemon-switch"
              />
            </Row>
            {s.enabled && (
              <Row title={t("daemon.set.quit")} hints={[t("daemon.set.quitHint")]} testId="daemon-quit-row">
                <Modes label={t("daemon.set.quit")} value={s.quit} options={DAEMON_QUITS.map((q: DaemonQuit) => ({ value: q, label: t(QUIT_WORDS[q]) }))} onChange={(v) => void feed.set({ quit: v as DaemonQuit })} testId="daemon-quit-pick" />
              </Row>
            )}
          </>
        ) : null}
        <Row title={t("daemon.state.title")} testId="daemon-state-row">
          <span className="mut" data-testid="daemon-state" data-state={s.state}>
            {[t(STATE_WORDS[s.state]), s.version ? t("daemon.state.version", { version: s.version }) : null, keeps].filter(Boolean).join(" · ")}
          </span>
        </Row>
        {s.enabled && s.state === "running" && (
          <Row title={t("daemon.stop.button")} hints={[t("daemon.stop.hint")]} testId="daemon-stop-row">
            <button type="button" className="st-btn danger" disabled={busy} onClick={() => void ask()} data-testid="daemon-stop-everything">
              {t("daemon.stop.button")}
            </button>
            {said && (
              <span className="mut" role="status" data-testid="daemon-stop-said">
                {said.kind === "done"
                  ? t("daemon.stop.done")
                  : said.kind === "nothing"
                    ? t("daemon.stop.nothing")
                    : said.kind === "changed"
                      ? t("daemon.stop.changed", { n: said.running })
                      : said.kind === "left"
                        ? t("daemon.degraded.left", { n: said.running })
                        : t("daemon.stop.failed")}
              </span>
            )}
          </Row>
        )}
      </div>
      {card !== null && <StopEverythingCard count={card} onStop={() => void stop()} onCancel={() => setCard(null)} />}
    </>
  );
}
