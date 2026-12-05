// What a row says about its own saving (save.ts): a small ring where the value is while the change is on its way, then "Saved" for two
// seconds. The place is always in the row and always a polite live region, so a screen reader that is on the row hears "Saved" (and
// "Saving") when it appears; a failed save is the row's own line under it (DevRow.tsx), said once as an alert.
import { Spinner } from "@manut/ui-kit";
import { t } from "../../i18n";
import type { SaveView } from "./save";

export function SaveMark({ save }: { save: SaveView }) {
  return (
    <span className="st-save" role="status" data-phase={save.phase} data-testid="row-save">
      {save.phase === "saving" && (
        <>
          <Spinner size={12} tone="current" />
          <span className="k-vh">{t("set.saving")}</span>
        </>
      )}
      {save.phase === "saved" && t("states.saved")}
    </span>
  );
}
