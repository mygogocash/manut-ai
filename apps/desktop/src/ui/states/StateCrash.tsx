// U10 shared crash recovery state primitive: standalone recovery view wired as the default fallback of ErrorBoundary.
// Renders without the app store, stays still on arrival, masks technical error text before display, reassures the user
// that nothing was sent, and offers Reopen plus an optional Tell the Manut team action.
import { useId } from "react";
import { maskSecrets } from "@manut/mask-secrets";
import { Button } from "@manut/ui-kit";
import type { Lang } from "../../i18n";
import { StateFace, type StateMemberId } from "./StateFace";
import { stateText } from "./statesCopy";
import "@manut/ui-kit/controls.css";
import "./statesU10.css";

export type StateCrashSurface = "full" | "section";

export interface StateCrashProps {
  readonly title?: string | undefined;
  readonly body?: string | undefined;
  /** Optional technical message kept collapsed under Details; always masked through maskSecrets before rendering. */
  readonly details?: string | undefined;
  /** Reopens or retries rendering the crashed view. */
  readonly onRetry?: (() => void) | undefined;
  readonly retryLabel?: string | undefined;
  /** Optional callback to open the team report flow. */
  readonly onReport?: (() => void) | undefined;
  readonly reportLabel?: string | undefined;
  /** "full" fills the viewport for root crashes; "section" stays bounded inside a page or pane. */
  readonly surface?: StateCrashSurface | undefined;
  readonly member?: StateMemberId | undefined;
  readonly lang?: Lang | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}

export function StateCrash({
  title,
  body,
  details,
  onRetry,
  retryLabel,
  onReport,
  reportLabel,
  surface = "full",
  member = "manut",
  lang,
  className,
  testId = "state-crash",
}: StateCrashProps) {
  const headingId = useId();
  const Heading = surface === "full" ? "h1" : "h2";
  const safeDetails = details ? maskSecrets(details) : "";

  return (
    <div
      className={`u10-state u10-crash ${surface === "full" ? "u10-crash-full" : "u10-crash-section"}${className ? ` ${className}` : ""}`}
      role="alert"
      aria-labelledby={headingId}
      data-surface={surface}
      data-testid={testId}
    >
      <div className="u10-crash-inner">
        <StateFace member={member} state="idle" size={surface === "full" ? 120 : 72} testId={`${testId}-face`} />
        <Heading id={headingId} className="u10-crash-title">
          {title ?? stateText("crash.title", undefined, lang)}
        </Heading>
        <p className="u10-crash-body">{body ?? stateText("crash.body", undefined, lang)}</p>
        {onRetry || onReport ? (
          <div className="u10-actions u10-actions-center">
            {onRetry ? (
              <Button kind="primary" onClick={onRetry} testId={`${testId}-retry`}>
                {retryLabel ?? stateText("crash.reopen", undefined, lang)}
              </Button>
            ) : null}
            {onReport ? (
              <Button kind="secondary" onClick={onReport} testId={`${testId}-report`}>
                {reportLabel ?? stateText("crash.report", undefined, lang)}
              </Button>
            ) : null}
          </div>
        ) : null}
        {safeDetails ? (
          <details className="u10-details" data-testid={`${testId}-details`}>
            <summary>{stateText("crash.details", undefined, lang)}</summary>
            <code className="u10-details-code" data-testid={`${testId}-details-code`}>
              {safeDetails}
            </code>
          </details>
        ) : null}
      </div>
    </div>
  );
}
