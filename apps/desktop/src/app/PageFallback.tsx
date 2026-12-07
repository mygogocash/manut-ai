// Quiet, accessible fallback and retryable ErrorBoundary wrapper for lazy-loaded secondary desktop pages and Settings
// (Perf Plan #9). Holds column space without spinners or custom animations while a chunk resolves, and isolates failed
// chunk loads to the route or Settings window so Chat, the sidebar and Settings' close button keep working with Retry.
import { lazy, Suspense, useEffect, useState, type FunctionComponent, type LazyExoticComponent, type ReactNode } from "react";
import { maskSecrets } from "@manut/mask-secrets";
import { t } from "../i18n";
import { LoadFailed } from "../pages/MenuPage";
import type { KeptError } from "../report/errors";
import { ErrorBoundary } from "../ui/ErrorBoundary";

export function PageFallback({ testId = "page-loading" }: { testId?: string }) {
  return (
    <div className="page-loading" role="status" aria-live="polite" data-testid={testId}>
      <span className="vh">{t("ui.loading")}</span>
    </div>
  );
}

/** A `React.lazy` entry whose cached component can be recreated on retry or route leave so a rejected chunk import does
 *  not permanently pin the route to a failed promise. */
export interface RetryableLazy<P extends object = Record<string, never>> {
  readonly load: () => Promise<{ default: FunctionComponent<P> }>;
  component: LazyExoticComponent<FunctionComponent<P>>;
  /** Replaces the cached `React.lazy` wrapper when it still equals `ifStill` (or unconditionally when omitted), so an
   *  unmount cleanup from a failed attempt never overwrites the fresh wrapper already created by Retry. */
  reset: (ifStill?: LazyExoticComponent<FunctionComponent<P>>) => void;
}

export function retryableLazy<P extends object = Record<string, never>>(
  load: () => Promise<{ default: FunctionComponent<P> }>,
): RetryableLazy<P> {
  // A wrapper that finds its import rejected replaces itself at once, but only while it is still the cached one, so the
  // route never keeps a pinned rejection when the person left before the failure UI mounted. The rejection still
  // reaches the error boundary through this wrapper, and a newer wrapper made by Retry is never overwritten.
  const make = (): LazyExoticComponent<FunctionComponent<P>> => {
    const self: LazyExoticComponent<FunctionComponent<P>> = lazy(() =>
      load().catch((e: unknown) => {
        entry.reset(self);
        throw e;
      }),
    );
    return self;
  };
  const entry: RetryableLazy<P> = {
    load,
    component: make(),
    reset(ifStill) {
      if (!ifStill || entry.component === ifStill) entry.component = make();
    },
  };
  return entry;
}

/** Resets a failed `RetryableLazy` entry when its error UI unmounts (such as navigating away or closing Settings), so
 *  reopening the route later automatically attempts a fresh dynamic import. */
function LazyLoadFailed<P extends object>({
  entry,
  failed,
  details,
  onRetry,
  testId,
}: {
  entry: RetryableLazy<P>;
  failed: LazyExoticComponent<FunctionComponent<P>>;
  details: string;
  onRetry: () => void;
  testId: string;
}) {
  useEffect(() => () => entry.reset(failed), [entry, failed]);
  return <LoadFailed details={details} onRetry={onRetry} testId={testId} />;
}

/** Retry removes the focused button when the boundary remounts, which would drop focus to the body and take Escape and Tab
 *  away from an enclosing dialog. Focus moves first to the nearest element that stays mounted (the dialog, or the main
 *  area), and only when it was on the failed view: focus the person already placed elsewhere is left alone. */
function keepFocus(failedTestId: string) {
  const active = document.activeElement;
  const failed = active?.closest(`[data-testid="${failedTestId}"]`);
  if (!failed) return;
  const stable = failed.parentElement?.closest<HTMLElement>('[tabindex], main');
  stable?.focus();
}

/** Wraps a `RetryableLazy` view in both a route-scoped ErrorBoundary (`source="page"`) and `<Suspense>`. Clicking Retry
 *  recreates the `React.lazy` wrapper before remounting the boundary so the browser retries the chunk fetch cleanly. */
export function LazyBoundary<P extends object>({
  entry,
  props,
  routeKey,
  fallback,
  errorTestId = "page-failed",
  source = "page",
}: {
  entry: RetryableLazy<P>;
  props: P;
  routeKey: string;
  fallback: ReactNode;
  errorTestId?: string;
  source?: KeptError["source"];
}) {
  const [attempt, setAttempt] = useState(0);
  const Component = entry.component;
  return (
    <ErrorBoundary
      key={`${routeKey}:${attempt}`}
      source={source}
      fallback={(e) => (
        <LazyLoadFailed
          entry={entry}
          failed={Component}
          details={maskSecrets(e.message || e.name)}
          testId={errorTestId}
          onRetry={() => {
            keepFocus(errorTestId);
            entry.reset(Component);
            setAttempt((n) => n + 1);
          }}
        />
      )}
    >
      <Suspense fallback={fallback}>
        <Component {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
