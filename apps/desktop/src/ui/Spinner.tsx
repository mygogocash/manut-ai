// The busy spinner is the kit's (packages/ui-kit/src/Spinner.tsx, moved there in item 321); the desktop's always says
// what it is to a screen reader, "Working" unless its caller says more.
import { Spinner as KitSpinner } from "@manut/ui-kit";
import { t } from "../i18n";

export function Spinner({ size = 12, label = t("ui.working") }: { size?: number; label?: string }) {
  return <KitSpinner size={size} label={label} />;
}
