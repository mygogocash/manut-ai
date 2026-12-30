// U10 shared empty state primitive: portrait or icon, clear heading at the page's level, plain one-line description,
// and at most primary + quiet starting actions. Supports the six canonical starter presets (needs, library, memory,
// payouts, routines, code) or custom copy from any feature page.
import type { ReactNode } from "react";
import type { FaceState } from "@manut/faces";
import type { Lang } from "../../i18n";
import { Icon, type IconName } from "../icons";
import { isStateAction, StateActionButton, StateFace, type StateAction, type StateMemberId } from "./StateFace";
import { stateText, type StateCopyKey } from "./statesCopy";
import "@manut/ui-kit/controls.css";
import "./statesU10.css";

export type StateEmptyPreset = "needs" | "library" | "memory" | "payouts" | "routines" | "code";

const PRESETS: Record<
  StateEmptyPreset,
  { readonly member: StateMemberId; readonly title: StateCopyKey; readonly line: StateCopyKey; readonly action: StateCopyKey }
> = {
  needs: { member: "mali", title: "empty.needs.title", line: "empty.needs.line", action: "empty.needs.action" },
  library: { member: "ploy", title: "empty.library.title", line: "empty.library.line", action: "empty.library.action" },
  memory: { member: "manut", title: "empty.memory.title", line: "empty.memory.line", action: "empty.memory.action" },
  payouts: { member: "arm", title: "empty.payouts.title", line: "empty.payouts.line", action: "empty.payouts.action" },
  routines: { member: "nok", title: "empty.routines.title", line: "empty.routines.line", action: "empty.routines.action" },
  code: { member: "kit", title: "empty.code.title", line: "empty.code.line", action: "empty.code.action" },
};

export interface StateEmptyProps {
  /** Optional preset supplying default member portrait, title, line, and action label. */
  readonly preset?: StateEmptyPreset | undefined;
  readonly title?: string | undefined;
  readonly line?: string | undefined;
  /** Team member portrait to draw (null hides portrait when a preset would otherwise supply one). */
  readonly member?: StateMemberId | null | undefined;
  readonly faceState?: FaceState | undefined;
  readonly faceSize?: number | undefined;
  /** Custom visual node rendered instead of member portrait or icon. */
  readonly face?: ReactNode;
  /** Line icon rendered inside a soft tile when no face or member is shown. */
  readonly icon?: IconName | undefined;
  /** Primary action button descriptor or custom node. */
  readonly action?: StateAction | ReactNode;
  /** Shorthand callback used with a preset's default action label when `action` is not passed. */
  readonly onAction?: (() => void) | undefined;
  readonly actionLabel?: string | undefined;
  /** Optional secondary action beside the primary action. */
  readonly secondaryAction?: StateAction | ReactNode;
  /** Wraps the empty state in the shared surface card (.u10-box). */
  readonly framed?: boolean | undefined;
  readonly level?: 1 | 2 | 3 | 4 | undefined;
  readonly lang?: Lang | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}

export function StateEmpty({
  preset,
  title,
  line,
  member,
  faceState = "idle",
  faceSize = 96,
  face,
  icon,
  action,
  onAction,
  actionLabel,
  secondaryAction,
  framed = false,
  level = 2,
  lang,
  className,
  testId = "state-empty",
}: StateEmptyProps) {
  const p = preset ? PRESETS[preset] : undefined;
  const resolvedTitle = title ?? (p ? stateText(p.title, undefined, lang) : stateText("empty.needs.title", undefined, lang));
  const resolvedLine = line ?? (p ? stateText(p.line, undefined, lang) : undefined);
  const resolvedMember = member === null ? null : (member ?? p?.member ?? null);
  const Heading = level === 1 ? "h1" : level === 3 ? "h3" : level === 4 ? "h4" : "h2";

  const primaryNode =
    action !== undefined ? (
      isStateAction(action) ? (
        <StateActionButton action={action} />
      ) : (
        action
      )
    ) : onAction ? (
      <StateActionButton
        action={{
          label: actionLabel ?? (p ? stateText(p.action, undefined, lang) : stateText("empty.code.action", undefined, lang)),
          onClick: onAction,
          kind: "secondary",
          testId: `${testId}-action`,
        }}
      />
    ) : null;

  const secondaryNode =
    secondaryAction !== undefined ? (
      isStateAction(secondaryAction) ? (
        <StateActionButton action={secondaryAction} />
      ) : (
        secondaryAction
      )
    ) : null;

  return (
    <div
      className={`u10-state u10-empty${framed ? " u10-box" : ""}${className ? ` ${className}` : ""}`}
      data-testid={testId}
      data-preset={preset}
    >
      {face ? (
        <div aria-hidden="true">{face}</div>
      ) : resolvedMember ? (
        <StateFace member={resolvedMember} state={faceState} size={faceSize} testId={`${testId}-face`} />
      ) : icon ? (
        <span className="u10-empty-icon" aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
      ) : null}
      <Heading className="u10-empty-title">{resolvedTitle}</Heading>
      {resolvedLine ? <p className="u10-empty-line">{resolvedLine}</p> : null}
      {primaryNode || secondaryNode ? (
        <div className="u10-actions u10-actions-center">
          {primaryNode}
          {secondaryNode}
        </div>
      ) : null}
    </div>
  );
}
