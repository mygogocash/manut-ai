// The update control in the sidebar's user row. Hidden until a newer signed release exists; then one
// small button ("Update to 0.1.2") asks first (manut will restart; chats, panels and sessions pick up where they
// were), then downloads and installs it, shows the progress, saves what is open and restarts manut.
// A failed check stays quiet and is tried again within minutes; coming back to the window checks too when the
// last good check is half an hour old (`watchForUpdates`). A failed install says why in one line.
// How the update is going is `updateState.ts`'s, shared with Settings › Updates (item 326): this is the button's view of it.
import { useEffect, useRef, useState } from "react";
import { Spinner } from "../ui";
import { t } from "../i18n";
import { runningLine, UpdateConfirm } from "./UpdateConfirm";
import { getSessions } from "../sessions/sessions";
import { sessionMode } from "../sessions/agents";
import { dismissFailedUpdate, installUpdate, useUpdates } from "./updateState";

export function UpdateButton() {
  const { state: st } = useUpdates();
  /** The release a restart confirm could belong to: the ready offer or the failed try. Null when no offer is shown. */
  const offered = st.kind === "ready" || st.kind === "failed" ? st.update.version : null;
  /** The release version the restart confirm was opened for, so a withdrawn or changed offer closes the dialog instead of letting it outlive its offer (item 326b). */
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const asking = askedFor !== null && askedFor === offered;
  const btn = useRef<HTMLButtonElement>(null);
  /** Cancel or Esc gives the focus back to the button once the dialog and its focus trap are gone. */
  const refocus = useRef(false);
  /** Dismissing a failed error hands focus back to the ready update button when the offer still stands. */
  const dismissed = useRef(false);
  useEffect(() => {
    if (asking || !refocus.current) return;
    refocus.current = false;
    btn.current?.focus();
  }, [asking]);
  // A restart confirm belongs only to the offer it was opened for: when a check withdraws the release or finds another one,
  // clear the open request so a later offer waits for its own press, and focus the new button when one is drawn.
  useEffect(() => {
    if (askedFor === null || askedFor === offered) return;
    setAskedFor(null);
    if (offered !== null) btn.current?.focus();
  }, [askedFor, offered]);
  // Dismissing a failed state unmounts the Dismiss button: put focus on the ready Update button when the offer remains.
  useEffect(() => {
    if (!dismissed.current || st.kind === "failed") return;
    dismissed.current = false;
    if (st.kind === "ready") btn.current?.focus();
  }, [st.kind]);

  if (st.kind === "none") return null;
  if (st.kind === "installing" || st.kind === "restarting") {
    const label = st.kind === "restarting" ? t("upd.restarting") : st.pct === null ? t("upd.updating") : t("upd.updatingPct", { n: st.pct });
    return (
      <span className="upd upd-busy" data-testid="update-progress" aria-live="polite">
        <Spinner size={10} label={label} />
        {label}
      </span>
    );
  }
  const update = st.update;
  const close = () => {
    refocus.current = true;
    setAskedFor(null);
  };
  const ss = asking ? getSessions().getState() : null;
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="upd"
        data-testid="update-btn"
        aria-haspopup="dialog"
        aria-expanded={asking}
        title={st.kind === "failed" ? st.error : t("upd.tip", { version: update.version })}
        onClick={() => setAskedFor(update.version)}
      >
        {st.kind === "failed" ? t("upd.retry") : t("upd.to", { version: st.update.version })}
      </button>
      {st.kind === "failed" && (
        <div className="upd-err-row">
          <span className="upd-err" role="alert" data-testid="update-error">
            {st.error}
          </span>
          <button
            type="button"
            className="upd-dismiss"
            aria-label={t("upd.dismiss")}
            title={t("upd.dismiss")}
            onClick={() => {
              dismissed.current = true;
              setAskedFor(null);
              dismissFailedUpdate();
            }}
            data-testid="update-dismiss"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      )}
      {asking && ss && (
        <UpdateConfirm
          version={update.version}
          running={runningLine(ss.list, (r) => sessionMode(ss.agents, r))}
          onCancel={close}
          onConfirm={() => {
            setAskedFor(null);
            void installUpdate(update);
          }}
        />
      )}
    </>
  );
}
