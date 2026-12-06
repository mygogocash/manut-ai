// The controls of a row that saves (item 326): the app's `Toggle` and `Modes`, which make their change through the row they are in
// (rowSave.ts), so the row shows a ring, "Saved" or "Couldn't save" for it with no more wiring than being drawn inside a `SavedRow`.
// Outside such a row they make the change and nothing else.
//
// They are separate from the shared ones on purpose. `Toggle` (pages/kit.tsx) and the kit's `Modes` are drawn all over the app and by
// tests that draw a view by calling its components as plain functions, which a hook in them would break; so the shared controls stay
// as they were, and only the pages of Settings that save import these.
import { Modes as KitModes, type ModesProps } from "@manut/ui-kit";
import { Toggle as PlainToggle } from "../../pages/kit";
import { useRowSave } from "./rowSave";

type ToggleProps = Parameters<typeof PlainToggle>[0];

/** On/off, made through the row: a handler that returns a promise has a ring until it settles, and a rejection is "Couldn't save". */
export function Toggle({ onChange, ...rest }: ToggleProps) {
  const run = useRowSave();
  return <PlainToggle {...rest} onChange={(on) => run(() => onChange(on))} />;
}

/** The segmented switch, made through the row. A handler that only asks a question first returns `NO_CHANGE` (save.ts). */
export function Modes({ onChange, ...rest }: ModesProps) {
  const run = useRowSave();
  return <KitModes {...rest} onChange={(value) => run(() => onChange(value))} />;
}
