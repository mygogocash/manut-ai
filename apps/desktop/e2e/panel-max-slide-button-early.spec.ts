// A real click on the panel button in the chat header during the restore slide, at the three earlier delays after Esc: never
// stolen by the slide (panel-max.ts, slideClickCases, says how). Three cases to a file, each about forty seconds on CI,
// so CI's shards can run the twelve side by side (item 180).
import { slideClickCases } from "./panel-max";

slideClickCases("panel-button", [120, 180, 220]);
