import { useEffect, useState } from "react";
import type { BridgeEvent } from "../lib/protocol";
import { BUDDY } from "../lib/lead";

/**
 * A count that goes up each time the host says the team's own state changed, for the Team page to read it again. The team's Pause
 * everyone can change while every member stays paused alone, so none of the page's other read triggers move, and the host says it with a
 * `bots.update` for the team's own name (CodeRabbit on #726). The subscription ends with the page, so a closed page counts nothing.
 */
export function useTeamReread(on: (fn: (ev: BridgeEvent) => void) => () => void): number {
  const [n, setN] = useState(0);
  useEffect(() => on((ev) => { if (ev.event === "bots.update" && ev.bot === BUDDY) setN((v) => v + 1); }), [on]);
  return n;
}
