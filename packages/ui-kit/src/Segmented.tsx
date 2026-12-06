// The segmented control (the board's "Segmented control" row) is the one segmented switch, Modes, with the board's
// hover fill and a focus ring on the focused choice added by controls.css's `.k-seg`, and the radio group's arrow keys
// turned on. It is not a second switch: Settings and the model menu keep drawing Modes as they did, keys included.
import { Modes, type ModesProps } from "./Modes";

export function Segmented(p: ModesProps) {
  return <Modes {...p} className={p.className ? `k-seg ${p.className}` : "k-seg"} arrows />;
}
