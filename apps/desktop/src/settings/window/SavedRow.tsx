// A row of Settings whose change saves at once and says what became of it (item 326, the flow's "The Settings window"): a ring where
// the value is while the change is on its way, "Saved" by the row for two seconds, and when it could not be saved the old value back and
// "Couldn't save" with the reason under the row's name. It is `Row` with its own `useSave` (save.ts), and it hands that saver's `run` to
// the controls inside it (rowSave.ts), so `Toggle` and `Modes`, and any control that calls `useRowSave`, report to it with no more
// wiring than being drawn inside it. A row that only shows a value, or does something other than change a setting, stays a plain `Row`.
import type { ComponentProps } from "react";
import { Row } from "../DevRow";
import { RowSaveContext } from "./rowSave";
import { useSave } from "./save";

type SavedRowProps = Omit<ComponentProps<typeof Row>, "save">;

export function SavedRow(props: SavedRowProps) {
  const saver = useSave();
  return (
    <RowSaveContext.Provider value={saver.run}>
      <Row {...props} save={saver.view} />
    </RowSaveContext.Provider>
  );
}
