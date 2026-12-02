// A lane's one mark as the kit's status dot (KitStatus's `dotst`), for the places with no room for a tag: the side menu's rows, the
// open lane's header and the palette's rows (item 167b). It is only the dot: the state's words come beside it, or, in a row with no
// room, after the title for a screen reader, since the kit sets a dot beside a word. The Lanes band has the room, so it draws the
// same mark as the kit's tag (Lanes.tsx), from the same `LaneMark`.
import "./laneDot.css";
import { CapsuleGlyph } from "../ui/StatusCapsule";
import type { LaneMark } from "./laneMark";

/** A working lane whose step is one of the status capsule's five states (`mark.capsule`, item 168) draws that step's grid where the dot
 *  pulsed, in the header of the open lane, which has the room. The grid pulses itself, so the dot's own pulse is off (laneDot.css); it
 *  is still decoration, since the words Working beside it say the state. */
export function LaneDot({ mark, testId }: { mark: { tone: LaneMark["tone"]; status: string; capsule?: LaneMark["capsule"] }; testId?: string }) {
  if (mark.status === "working" && mark.capsule) {
    return (
      <span className="lane-dot run capsule-mark" aria-hidden="true" data-testid={testId} data-tone="run" data-status="working" data-capsule={mark.capsule}>
        <CapsuleGlyph state={mark.capsule} />
      </span>
    );
  }
  return <span className={`lane-dot${mark.tone ? ` ${mark.tone}` : ""}`} aria-hidden="true" data-testid={testId} data-tone={mark.tone || "plain"} data-status={mark.status} />;
}
