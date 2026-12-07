import { lazy, Suspense } from "react";
import { useStore } from "../state/store";
import { SettingsWindow } from "../settings/window/SettingsWindow";
import { PageFallback } from "./PageFallback";

// Settings.slot.tsx (and all Settings pages, PeoplePane, ConsentPane, SecurityPane and WorkflowsPage) loads lazily when
// Settings is first opened rather than on initial app startup (Perf Plan #9).
const LazySettings = lazy(() => import("../settings/Settings.slot"));

/** While `ui.view === "settings"`: the Settings window, over the app (item 326), holding the Settings content.
 *  The place the person came from stays drawn behind it (App.tsx), and closing the window returns to it. */
export function SettingsView() {
  const s = useStore();
  return (
    <SettingsWindow onClose={() => s.closeSettings(true)}>
      <Suspense fallback={<PageFallback testId="settings-loading" />}>
        <LazySettings page={s.ui.settingsPage} onClose={() => s.closeSettings(true)} />
      </Suspense>
    </SettingsWindow>
  );
}
