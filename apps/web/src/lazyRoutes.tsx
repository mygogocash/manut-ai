/// Lazy route boundaries for `App.tsx` so standalone link pages (`/approve/*`, `/delete/*`, `/join/*`, `/shared/*`,
/// `/paid`, `/open/*`, `/receipt/*`) never download the operator console (`OpsConsole`, `ops/words/*`, `qrcode`) or
/// the owner's web app (`OwnerApp`, `machine-client`, `mobile-ui`) on first load.
import { lazy, Suspense } from "react";
import { Loading } from "./ui/owner";

/// English loading labels for the two lazy route boundaries (`/app/` and `/ops` are English-only, matching
/// `ErrorBoundary.tsx`'s `FAILED_WORDS`; keeping these local avoids pulling `@manut/mobile-ui` or `ops/words/*`
/// into the `/` entry chunk).
export const LAZY_ROUTE_WORDS = {
  app: "Opening Manut AI",
  ops: "Opening console",
} as const;

const OwnerAppLazy = lazy(() => import("./app/OwnerApp").then((mod) => ({ default: mod.OwnerApp })));
const OpsConsoleLazy = lazy(() => import("./ops/OpsConsole").then((mod) => ({ default: mod.OpsConsole })));

export function LazyOwnerApp() {
  return (
    <Suspense fallback={<Loading label={LAZY_ROUTE_WORDS.app} />}>
      <OwnerAppLazy />
    </Suspense>
  );
}

export function LazyOpsConsole() {
  return (
    <Suspense fallback={<Loading label={LAZY_ROUTE_WORDS.ops} />}>
      <OpsConsoleLazy />
    </Suspense>
  );
}
