// A real click on the places chip in the chat header during the restore slide, at the three later delays after Esc: never
// stolen by the slide (panel-max.ts, slideClickCases, says how). Three cases to a file, each about forty seconds on CI,
// so CI's shards can run the twelve side by side (item 180).
import { slideClickCases } from "./panel-max";

slideClickCases("places", [280, 350, 450]);
