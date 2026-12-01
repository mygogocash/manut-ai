// The card for a helper whose terminals cannot reach Apple's certificate service (item 153i; docs/terminal-daemon.md, "What
// Paradev's trustd lesson means here", rule S9). It shows on Settings > Terminal and on the Code page, and only while the
// switch is on, the helper is degraded and it keeps terminals. It asks one thing: Restart, a press that names how many
// terminals it ends. Nothing ends without the press, and the shell ends exactly that many or none.
//
// `HelperCardView` takes everything it shows as props and uses no hooks, so a test can draw it; `HelperCard` reads the
// helper's status.
import "./helper.css";
import { useEffect } from "react";
import { t } from "../i18n";
import { degradedWithSessions, helperStore, useHelper, type HelperNote, type HelperStatus } from "./helper";

export interface HelperCardProps {
  status: HelperStatus;
  busy: boolean;
  note: HelperNote | null;
  /** The press: `named` is the number on the button. */
  onRestart(named: number): void;
}

function noteWords(note: HelperNote): string {
  switch (note.kind) {
    case "stopped":
      return t("daemon.degraded.done", { n: note.ended });
    case "count_changed":
      return t("daemon.degraded.changed", { n: note.now });
    case "still_running":
      return t("daemon.degraded.left", { n: note.left });
    default:
      return t("daemon.degraded.failed");
  }
}

export function HelperCardView({ status, busy, note, onRestart }: HelperCardProps) {
  const ask = degradedWithSessions(status);
  if (!ask && !note) return null;
  const n = status.sessions;
  return (
    <section className="hp-card" aria-label={t("daemon.degraded.title")} data-testid="helper-degraded">
      {ask && (
        <>
          <h3 className="hp-title">{t("daemon.degraded.title")}</h3>
          <p>{t("daemon.degraded.body")}</p>
          <p className="hp-ends">{t("daemon.degraded.ends")}</p>
          <div className="hp-acts">
            <button type="button" className="hp-btn" disabled={busy} onClick={() => onRestart(n)} data-testid="helper-restart">
              {busy ? t("daemon.degraded.busy") : n === 1 ? t("daemon.degraded.restart.one") : t("daemon.degraded.restart.many", { n })}
            </button>
          </div>
        </>
      )}
      {note && (
        <p className="hp-note" role={note.kind === "stopped" ? "status" : "alert"} data-testid="helper-note">
          {noteWords(note)}
        </p>
      )}
    </section>
  );
}

export function HelperCard() {
  const { status, busy, note } = useHelper();
  const store = helperStore();
  useEffect(() => {
    const read = () => {
      void store.load();
    };
    read();
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("focus", read);
      store.clearNote();
    };
  }, [store]);
  return <HelperCardView status={status} busy={busy} note={note} onRestart={(named) => void store.restart(named)} />;
}
