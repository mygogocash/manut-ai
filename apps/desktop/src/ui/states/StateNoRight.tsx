// U10 shared permission / owner-only state primitive. Kept strictly distinct from StateEmpty so a 403 or restricted
// surface is never misread as having no records.
import { useId } from "react";
import { Button } from "@manut/ui-kit";
import type { Lang } from "../../i18n";
import { Icon } from "../icons";
import { StateFace, type StateMemberId } from "./StateFace";
import { stateText } from "./statesCopy";
import "@manut/ui-kit/controls.css";
import "./statesU10.css";

export interface StateNoRightProps {
  /** Member portrait shown above the message; pass `null` to draw a lock icon instead. */
  readonly member?: StateMemberId | null | undefined;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  /** Optional named area, owner, and viewer to compose the localized explanation cleanly. */
  readonly area?: string | undefined;
  readonly ownerName?: string | undefined;
  readonly viewerName?: string | undefined;
  /** Requests access from the owner. */
  readonly onRequestAccess?: (() => void) | undefined;
  readonly requestLabel?: string | undefined;
  readonly requestBusy?: boolean | undefined;
  readonly requestSent?: boolean | undefined;
  /** Returns to a page the viewer can access (typically Home). */
  readonly onBack?: (() => void) | undefined;
  readonly backLabel?: string | undefined;
  readonly level?: 1 | 2 | 3 | undefined;
  readonly lang?: Lang | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}

export function StateNoRight({
  member = "arm",
  title,
  description,
  area,
  ownerName,
  viewerName,
  onRequestAccess,
  requestLabel,
  requestBusy = false,
  requestSent = false,
  onBack,
  backLabel,
  level = 2,
  lang,
  className,
  testId = "state-no-right",
}: StateNoRightProps) {
  const headingId = useId();
  const Heading = level === 1 ? "h1" : level === 3 ? "h3" : "h2";

  const headingText = title ?? stateText("noRight.title", undefined, lang);
  const bodyText =
    description ??
    (area && ownerName && viewerName
      ? stateText("noRight.bodyNamed", { area, owner: ownerName, viewer: viewerName }, lang)
      : stateText("noRight.body", undefined, lang));

  const primaryLabel =
    requestLabel ??
    (ownerName ? stateText("noRight.requestOwner", { owner: ownerName }, lang) : stateText("noRight.request", undefined, lang));

  return (
    <section
      className={`u10-state u10-empty${className ? ` ${className}` : ""}`}
      aria-labelledby={headingId}
      data-testid={testId}
    >
      {member !== null ? (
        <StateFace member={member} state="idle" size={96} testId={`${testId}-face`} />
      ) : (
        <span className="u10-empty-icon" aria-hidden="true">
          <Icon name="lock" size={20} />
        </span>
      )}
      <Heading id={headingId} className="u10-empty-title">
        {headingText}
      </Heading>
      <p className="u10-empty-line">{bodyText}</p>
      {onRequestAccess || onBack ? (
        <div className="u10-actions u10-actions-center">
          {onRequestAccess ? (
            <Button
              kind="primary"
              onClick={onRequestAccess}
              busy={requestBusy}
              disabled={requestSent}
              testId={`${testId}-request`}
            >
              {primaryLabel}
            </Button>
          ) : null}
          {onBack ? (
            <Button kind="quiet" onClick={onBack} testId={`${testId}-back`}>
              {backLabel ?? stateText("noRight.back", undefined, lang)}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div role="status" aria-live="polite" data-testid={`${testId}-status`}>
        {requestSent ? <p className="u10-status-note">{stateText("noRight.requested", undefined, lang)}</p> : null}
      </div>
    </section>
  );
}
