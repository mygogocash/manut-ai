// A lane's one mark as the kit's status dot (KitStatus's `dotst`), for the places with no room for a tag: the side menu's rows, the
// open lane's header and the palette's rows (item 167b). It is only the dot: the state's words come beside it, or, in a row with no
// room, after the title for a screen reader, since the kit sets a dot beside a word. The Lanes band has the room, so it draws the
// same mark as the kit's tag (Lanes.tsx), from the same `LaneMark`.
import "./laneDot.css";
import type { LaneMark } from "./laneMark";

export function LaneDot({ mark, testId }: { mark: { tone: LaneMark["tone"]; status: string }; testId?: string }) {
  return <span className={`lane-dot${mark.tone ? ` ${mark.tone}` : ""}`} aria-hidden="true" data-testid={testId} data-tone={mark.tone || "plain"} data-status={mark.status} />;
}
