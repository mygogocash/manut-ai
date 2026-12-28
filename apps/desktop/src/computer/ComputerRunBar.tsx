// Small floating bar shown while a computer use job runs (item 407, docs/computer-use.md): names what it is doing and
// offers Stop (and shows a brief notice if the person took over). Focus moves back to the chat box or main landmark
// before Stop or Dismiss removes the button (`coderabbit-ui.md`).
import { useEffect, useRef } from "react";
import { t } from "../i18n";
import { CloseIcon } from "../ui";
import { dismissComputerJob, startComputerJobListen, stopComputerJob, useComputerRun } from "./computerRun";
import "./computerRunBar.css";

function moveFocusBeforeHide(container: HTMLElement | null): void {
  if (typeof document === "undefined" || !container) return;
  const active = document.activeElement;
  if (!active || !container.contains(active)) return;
  const target =
    document.querySelector<HTMLElement>('textarea[data-testid="composer"]:not([disabled])') ??
    document.querySelector<HTMLElement>("main[tabindex]");
  target?.focus();
}

export function ComputerRunBar() {
  const { job, stopping, stopError } = useComputerRun();
  const barRef = useRef<HTMLElement>(null);

  useEffect(() => startComputerJobListen(), []);

  const visible = job !== null && (job.state === "running" || job.state === "paused");
  const liveText =
    job?.state === "stopped"
      ? t("computer.bar.stopped")
      : job?.state === "paused"
        ? job.app
          ? t("computer.bar.pausedApp", { app: job.app })
          : t("computer.bar.paused")
        : "";

  const handleStop = () => {
    moveFocusBeforeHide(barRef.current);
    void stopComputerJob();
  };

  const handleDismiss = () => {
    moveFocusBeforeHide(barRef.current);
    dismissComputerJob();
  };

  return (
    <>
      <span className="k-vh" role="status" aria-live="polite" data-testid="computer-run-live">
        {liveText}
      </span>
      {visible && job && (
        <section
          ref={barRef}
          className={`cr-bar${job.state === "paused" ? " cr-bar-paused" : ""}`}
          role="region"
          aria-label={t("computer.bar.region")}
          data-testid="computer-run-bar"
          data-state={job.state}
        >
          {job.state === "running" ? (
            <>
              <span className="cr-dot" aria-hidden="true" />
              <div className="cr-body">
                <span className="cr-doing" data-testid="computer-run-doing">
                  {job.doing || t("computer.bar.working")}
                </span>
                <span className="cr-hint" data-testid="computer-run-hint">
                  {stopError ? t("computer.bar.stopFailed") : t("computer.bar.escHint")}
                </span>
              </div>
              <button
                type="button"
                className="cr-stop"
                onClick={handleStop}
                disabled={stopping}
                data-testid="computer-run-stop"
              >
                {stopping ? t("computer.bar.stopping") : t("computer.bar.stop")}
              </button>
            </>
          ) : (
            <>
              <span className="cr-doing" data-testid="computer-run-paused">
                {job.app ? t("computer.bar.pausedApp", { app: job.app }) : t("computer.bar.paused")}
              </span>
              <button
                type="button"
                className="ui-ib"
                onClick={handleDismiss}
                aria-label={t("computer.bar.dismiss")}
                title={t("computer.bar.dismiss")}
                data-testid="computer-run-dismiss"
              >
                <CloseIcon />
              </button>
            </>
          )}
        </section>
      )}
    </>
  );
}
