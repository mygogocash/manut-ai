// U10 shared outage / temporarily unavailable state primitive: top warning banner, paused portrait with outage start
// time, and a clear two-part checklist showing what still works offline vs what waits until service is back.
import { Button } from "@manut/ui-kit";
import type { Lang } from "../../i18n";
import { Icon } from "../icons";
import { StateActionButton, StateFace, type StateAction, type StateMemberId } from "./StateFace";
import { stateText } from "./statesCopy";
import "./statesU10.css";

export interface StateDownProps {
  readonly banner?: string | undefined;
  readonly title?: string | undefined;
  /** Optional formatted start time (for example "15:20") shown under the title. */
  readonly since?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly member?: StateMemberId | undefined;
  /** Actions that remain available while the service is down. */
  readonly available?: readonly string[] | undefined;
  /** Actions temporarily unavailable until the service recovers. */
  readonly unavailable?: readonly string[] | undefined;
  readonly availableTitle?: string | undefined;
  readonly unavailableTitle?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly retryLabel?: string | undefined;
  readonly retryBusy?: boolean | undefined;
  readonly action?: StateAction | undefined;
  readonly level?: 1 | 2 | 3 | undefined;
  readonly lang?: Lang | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}

export function StateDown({
  banner,
  title,
  since,
  subtitle,
  member = "manut",
  available,
  unavailable,
  availableTitle,
  unavailableTitle,
  onRetry,
  retryLabel,
  retryBusy = false,
  action,
  level = 2,
  lang,
  className,
  testId = "state-down",
}: StateDownProps) {
  const Heading = level === 1 ? "h1" : level === 3 ? "h3" : "h2";
  const bannerText = banner ?? stateText("down.banner", undefined, lang);
  const headingText = title ?? stateText("down.title", undefined, lang);
  const subtitleText =
    subtitle ?? (since ? stateText("down.since", { since }, lang) : stateText("down.subtitle", undefined, lang));

  const canItems = available ?? [
    stateText("down.canRead", undefined, lang),
    stateText("down.canDraft", undefined, lang),
    stateText("down.canLocal", undefined, lang),
  ];
  const cannotItems = unavailable ?? [
    stateText("down.cannotSend", undefined, lang),
    stateText("down.cannotCloud", undefined, lang),
  ];

  return (
    <section className={`u10-state u10-down${className ? ` ${className}` : ""}`} data-testid={testId}>
      <div className="u10-ban u10-ban-wait" role="status" aria-live="polite" data-testid={`${testId}-banner`}>
        <span className="u10-ban-ic" aria-hidden="true">
          <Icon name="clock" />
        </span>
        <span className="u10-ban-text">{bannerText}</span>
      </div>

      <div className="u10-empty">
        <StateFace member={member} state="paused" size={96} testId={`${testId}-face`} />
        <Heading className="u10-empty-title">{headingText}</Heading>
        <p className="u10-empty-line">{subtitleText}</p>
        {onRetry || action ? (
          <div className="u10-actions u10-actions-center">
            {onRetry ? (
              <Button kind="secondary" onClick={onRetry} busy={retryBusy} testId={`${testId}-retry`}>
                <Icon name="rotate-cw" />
                {retryLabel ?? stateText("down.retry", undefined, lang)}
              </Button>
            ) : null}
            {action ? <StateActionButton action={action} /> : null}
          </div>
        ) : null}
      </div>

      {canItems.length > 0 || cannotItems.length > 0 ? (
        <div className="u10-box" data-testid={`${testId}-capabilities`}>
          {canItems.length > 0 ? (
            <div className="u10-down-group">
              <h3 className="u10-down-heading">{availableTitle ?? stateText("down.canTitle", undefined, lang)}</h3>
              <ul className="u10-steps" data-testid={`${testId}-available`}>
                {canItems.map((item, idx) => (
                  <li key={idx} className="u10-steps-item" data-state="available">
                    <span className="u10-steps-ic" aria-hidden="true">
                      <Icon name="check" />
                    </span>
                    <span className="u10-steps-text">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {cannotItems.length > 0 ? (
            <div className="u10-down-group">
              <h3 className="u10-down-heading">{unavailableTitle ?? stateText("down.cannotTitle", undefined, lang)}</h3>
              <ul className="u10-steps" data-testid={`${testId}-unavailable`}>
                {cannotItems.map((item, idx) => (
                  <li key={idx} className="u10-steps-item" data-state="unavailable">
                    <span className="u10-steps-ic" aria-hidden="true">
                      <Icon name="clock" />
                    </span>
                    <span className="u10-steps-text">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
