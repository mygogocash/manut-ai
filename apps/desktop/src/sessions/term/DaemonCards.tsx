// The two cards of the terminal helper (item 153f). Both end a person's work only on a press, and both name how many programs
// that is first (rule S9):
//
// - the quit card: Command+Q or Quit in the menu bar finds programs kept in the helper and the saved answer is Ask, so the shell
//   holds the exit and tells the page, and this card asks. Keep running and quit ends nothing. Stop and quit is the only thing here
//   that ends them. Cancel keeps the app open. "Asks still wait for you" is said on the card, because while the app is closed
//   nothing is allowed, approved or answered.
// - Stop everything's card: the button in Settings, Terminal opens it with the number that runs, and only its Stop (with that
//   number) asks the shell to stop them.
import "./daemon.css";
import { useEffect, useState } from "react";
import { t } from "../../i18n";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { getHost } from "../host";
import type { DaemonQuitAsk } from "./daemon";
import { countsWords } from "./daemonWords";

/** The quit card, over whatever is showing, when the shell asks. */
export function DaemonQuitCard() {
  const [ask, setAsk] = useState<DaemonQuitAsk | null>(null);
  const [always, setAlways] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => getHost().onDaemonQuitAsk?.((a) => (setFailed(false), setAsk(a))), []);
  if (!ask) return null;
  const answer = (what: "keep" | "stop" | "cancel") => {
    const done = () => {
      setAsk(null);
      setAlways(false);
    };
    if (what === "cancel") {
      void Promise.resolve(getHost().daemonQuit?.("cancel")).catch(() => undefined);
      return done();
    }
    // the shell quits on a Keep or a Stop; it refuses an answer to a question it did not ask, which says so here
    void Promise.resolve(getHost().daemonQuit?.(what, always))
      .then(done)
      .catch(() => setFailed(true));
  };
  return (
    <ConfirmDialog
      title={t("daemon.quit.title")}
      testId="daemon-quit"
      footClass="dq-foot"
      onCancel={() => answer("cancel")}
      buttons={(primary) => (
        <>
          <button type="button" className="upd-dlg-btn" onClick={() => answer("cancel")} data-testid="daemon-quit-cancel">
            {t("daemon.quit.cancel")}
          </button>
          <button type="button" className="upd-dlg-btn" onClick={() => answer("stop")} data-testid="daemon-quit-stop">
            {t("daemon.quit.stop")}
          </button>
          <button ref={primary} type="button" className="upd-dlg-btn primary" onClick={() => answer("keep")} data-testid="daemon-quit-keep">
            {t("daemon.quit.keep")}
          </button>
        </>
      )}
    >
      <p data-testid="daemon-quit-what">{t("daemon.quit.body", { what: countsWords(ask) })}</p>
      <p data-testid="daemon-quit-note">{t("daemon.quit.note")}</p>
      <label className="dq-always">
        <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} data-testid="daemon-quit-always" /> {t("daemon.quit.always")}
      </label>
      {failed && <p role="alert">{t("daemon.stop.failed")}</p>}
    </ConfirmDialog>
  );
}

/** Stop everything's card: `count` programs run in the helper, and Stop asks the shell to stop exactly that many. */
export function StopEverythingCard({ count, onStop, onCancel }: { count: number; onStop: () => void; onCancel: () => void }) {
  return (
    <ConfirmDialog
      title={t("daemon.stop.title")}
      testId="daemon-stop-card"
      onCancel={onCancel}
      buttons={(primary) => (
        <>
          <button ref={primary} type="button" className="upd-dlg-btn primary" onClick={onCancel} data-testid="daemon-stop-cancel">
            {t("daemon.stop.cancel")}
          </button>
          <button type="button" className="upd-dlg-btn" onClick={onStop} data-testid="daemon-stop-confirm">
            {count === 1 ? t("daemon.stop.confirmOne") : t("daemon.stop.confirmMany", { n: count })}
          </button>
        </>
      )}
    >
      <p data-testid="daemon-stop-count">{count === 1 ? t("daemon.stop.bodyOne") : t("daemon.stop.bodyMany", { n: count })}</p>
    </ConfirmDialog>
  );
}
