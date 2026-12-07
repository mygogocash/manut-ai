// Quiet, accessible fallback rendered inside Suspense boundaries while a lazy-loaded secondary desktop page chunk
// resolves (Perf Plan #9). Holds full column height so layout never jumps and announces loading politely to screen
// readers without adding spinners or custom animations.
import { t } from "../i18n";

export function PageFallback({ testId = "page-loading" }: { testId?: string }) {
  return (
    <div className="page-loading" role="status" aria-live="polite" data-testid={testId}>
      <span className="vh">{t("ui.loading")}</span>
    </div>
  );
}
