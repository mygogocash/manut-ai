// Access-change and honest refresh-failure notice for helpers (item #1134, UX U06; docs/design/redesign/flows/team.md).
// Built exclusively on @manut/ui-kit's Banner and Button so contrast, motion, focus rings, and live announcements match
// the rest of the desktop app in both themes and all supported locales.
import type { Ref } from "react";
import { Banner, Button } from "@manut/ui-kit";
import { t } from "../i18n";
import { Icon } from "../ui/icons";
import { accessChangeMessage, type AccessTransition } from "./helperAccess";

export interface AccessChangedNoticeProps {
  /** Active access transition to announce once, or null when none. */
  transition: AccessTransition | null;
  /** True when the latest access refresh failed: shows honest retry state, never claims removal. */
  refreshFailed?: boolean;
  /** True while retrying a failed refresh. */
  retrying?: boolean;
  /** Safe return button label when access changed (e.g. "Go to Needs you", "Back to home", or "Close"). */
  returnLabel?: string;
  /** Safe return handler when access changed. */
  onReturn?: () => void;
  /** Retry handler for a failed refresh. */
  onRetry?: () => void;
  /** Optional dismiss handler for informational notices. */
  onDismiss?: () => void;
  /** Focusable wrapper ref for returning focus cleanly after dismissing an unauthorized form or review surface. */
  focusRef?: Ref<HTMLDivElement>;
}

export function AccessChangedNotice({
  transition,
  refreshFailed = false,
  retrying = false,
  returnLabel,
  onReturn,
  onRetry,
  onDismiss,
  focusRef,
}: AccessChangedNoticeProps) {
  if (refreshFailed) {
    return (
      <div ref={focusRef} tabIndex={-1} className="access-notice" data-testid="access-changed-wrap" data-change="refresh_failed">
        <Banner
          tone="bad"
          icon={<Icon name="circle-alert" />}
          say={t("people.access.refreshFailed")}
          action={
            onRetry ? (
              <Button kind="secondary" onClick={onRetry} busy={retrying} testId="access-refresh-retry">
                {t("people.retry")}
              </Button>
            ) : undefined
          }
          testId="access-refresh-failed"
        >
          {t("people.access.refreshFailedDetail")}
        </Banner>
      </div>
    );
  }

  if (!transition) return null;

  const { title, body } = accessChangeMessage(transition);
  const tone = transition.kind === "removed" ? "bad" : "warn";
  const label = returnLabel || t("people.access.returnHome");

  return (
    <div ref={focusRef} tabIndex={-1} className="access-notice" data-testid="access-changed-wrap" data-change={transition.kind}>
      <Banner
        tone={tone}
        urgent={transition.mustDismissReview}
        icon={<Icon name="circle-alert" />}
        say={title}
        action={
          onReturn ? (
            <Button kind="secondary" onClick={onReturn} testId="access-changed-return">
              {label}
            </Button>
          ) : onDismiss ? (
            <Button kind="quiet" onClick={onDismiss} testId="access-changed-dismiss">
              {t("people.access.close")}
            </Button>
          ) : undefined
        }
        testId="access-changed-notice"
      >
        {body}
      </Banner>
    </div>
  );
}
