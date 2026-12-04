// The segmented control (the board's "Segmented control" row) is the one segmented switch, Modes, with the board's
// hover fill and its focus ring around the whole group added by controls.css's `.k-seg`. It is not a second switch:
// Settings and the model menu keep drawing Modes as they did.
import { Modes, type ModesProps } from "./Modes";

export function Segmented(p: ModesProps) {
  return <Modes {...p} className={p.className ? `k-seg ${p.className}` : "k-seg"} />;
}
