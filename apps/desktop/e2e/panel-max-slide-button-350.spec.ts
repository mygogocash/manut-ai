// A real click on the panel button in the chat header 350ms after Esc during the restore slide is never stolen by the
// slide (panel-max.ts, slideClickCases). One case per file lets CI's eight shards pack the twelve 32-to-39s cases
// evenly without leaving idle workers behind long single-worker specs (perf item 12).
import { slideClickCases } from "./panel-max";

slideClickCases("panel-button", [350]);
