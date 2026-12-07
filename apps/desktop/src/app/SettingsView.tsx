import { useStore } from "../state/store";
import { t } from "../i18n";
import { slots } from "../features";
import { SettingsWindow } from "../settings/window/SettingsWindow";

/** While `ui.view === "settings"`: the Settings window, over the app (item 326), holding the `settings` slot (or a plain note).
 *  The place the person came from stays drawn behind it (App.tsx), and closing the window returns to it. */
export function SettingsView() {
  const s = useStore();
  const Settings = slots.settings;
  return (
    <SettingsWindow onClose={() => s.closeSettings(true)}>
      {Settings ? (
        <Settings page={s.ui.settingsPage} onClose={() => s.closeSettings(true)} />
      ) : (
        <p className="plain-note">{t("set.unavailable")}</p>
      )}
    </SettingsWindow>
  );
}
