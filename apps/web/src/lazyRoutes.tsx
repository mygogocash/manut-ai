/// Lazy route boundaries for `App.tsx` so standalone link pages (`/approve/*`, `/delete/*`, `/join/*`, `/shared/*`,
/// `/paid`, `/open/*`, `/receipt/*`) never download the operator console (`OpsConsole`, `ops/words/*`, `qrcode`) or
/// the owner's web app (`OwnerApp`, `machine-client`, `mobile-ui`) on first load.
import { lazy, Suspense } from "react";
import { Loading } from "./ui/owner";

const OwnerAppLazy = lazy(() => import("./app/OwnerApp").then((mod) => ({ default: mod.OwnerApp })));
const OpsConsoleLazy = lazy(() => import("./ops/OpsConsole").then((mod) => ({ default: mod.OpsConsole })));

export function LazyOwnerApp() {
  return (
    <Suspense fallback={<Loading label="Opening Manut AI" />}>
      <OwnerAppLazy />
    </Suspense>
  );
}

export function LazyOpsConsole() {
  return (
    <Suspense fallback={<Loading label="Opening console" />}>
      <OpsConsoleLazy />
    </Suspense>
  );
}
