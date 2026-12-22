// A lane's state as the kit's tag (item 328): the state in a word, with the dot and the colour of its tone, drawn by the approved control
// (packages/ui-kit Tag) wherever the Code room says a lane's state: a row of the Lanes band, the open lane's header, an owner's card.
// What it says is the one mark every place that lists a lane draws (laneMark.ts), so no two of them can say different things; this only
// draws it. The mark's own tone (ok, err, run, warn, or plain) is kept as `data-mark`, which the tests of those places read beside the
// tag's own `data-tone` (ok, bad, work, wait or idle), and the state it is the mark of as `data-status` where the place has one.
import { Tag } from "@manut/ui-kit";
import type { ReactNode } from "react";
import { t } from "../i18n";
import { tagTone, type LaneTone } from "./laneMark";

export interface LaneTagProps {
  /** The mark's tone (`laneMarkOf(...).tone`). */
  tone: LaneTone;
  /** The state in words, with whatever the place adds to them (the time a turn has run). */
  children: ReactNode;
  testId?: string;
  /** What the state means, shown when it is pointed at. */
  title?: string | undefined;
  /** The lane's state as `laneStatus` decided it, for a place whose styles and tests read it. */
  status?: string | undefined;
}

export function LaneTag({ tone, children, testId, title, status }: LaneTagProps) {
  return (
    <Tag tone={tagTone(tone)} testId={testId} title={title} extra={{ "data-mark": tone || "plain", ...(status ? { "data-status": status } : {}) }}>
      {children}
    </Tag>
  );
}

/** Compact @manut/ui-kit Tag shown on a lane row whose output was restored/replayed from before a restart (UX E07, #1121). */
export function ReplayedLaneTag({ testId = "lane-recovery-tag" }: { testId?: string }) {
  return (
    <Tag
      tone="wait"
      testId={testId}
      title={t("resume.history.replayedTip")}
      extra={{ "data-recovery": "replayed" }}
    >
      {t("resume.history.replayed")}
    </Tag>
  );
}
