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
  const entry: RetryableLazy<P> = {
    load,
    component: lazy(load),
    reset(ifStill) {
      if (!ifStill || entry.component === ifStill) entry.component = lazy(load);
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
