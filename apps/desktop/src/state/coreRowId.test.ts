// Item 221g: a turn's row takes the id the session core gave it on its `turn.start` (`turn_id`), so main's store and a lane's own window
// name it alike. Anything that is not exactly the core's shape, and an id the chat already holds, falls back to the chat's own count.
import { describe, expect, it } from "vitest";
import type { BridgeEvent } from "../lib/protocol";
import { coreRowId, isCoreRow } from "./helpers";
import { initialState, reduce, type Action, type AppState } from "./store";

const KEY = "agent:s1";
const ID = "ct-0123456789abcdef-12";

function activityIds(starts: Record<string, unknown>[]): string[] {
  let s: AppState = reduce(initialState(), { type: "chat.opened", bot: KEY, res: { session_id: KEY, messages: [], running: false, model: "", provider: "", reasoning: "" }, now: 1 });
  starts.forEach((ev, i) => {
    s = reduce(s, { type: "event", ev: { event: "turn.start", ...ev, bot: KEY } as unknown as BridgeEvent, now: 100 * (i + 1) } as Action);
    s = reduce(s, { type: "event", ev: { event: "turn.end", outcome: "done", bot: KEY } as unknown as BridgeEvent, now: 100 * (i + 1) + 50 } as Action);
  });
  return s.chats[KEY]!.items.filter((i) => i.kind === "activity").map((i) => i.id);
}

describe("the core's row id for a turn", () => {
  it("names the turn's row", () => {
    expect(activityIds([{ turn: 12, turn_id: ID }])).toEqual([ID]);
  });

  it("refuses every other shape, and the chat's own count names the row", () => {
    const shapes: unknown[] = [undefined, 12, "", "ct-0123456789abcdef-0", "ct-0123456789ABCDEF-1", "ct-0123456789abcde-1", `${ID}-a`, ` ${ID}`, `${ID}\n`, "ct-0123456789abcdef-123456789012345678901", { id: ID }];
    for (const v of shapes) expect(coreRowId(v)).toBeNull();
    expect(activityIds([{ turn_id: "act-9" }])).toEqual([`${KEY}-t1`]);
  });

  it("names a second start under the same id by the chat's count, so no two rows share one", () => {
    expect(activityIds([{ turn_id: ID }, { turn_id: ID }])).toEqual([ID, `${KEY}-t2`]);
  });

  it("knows a turn's row and its kept answer as the core's, and nothing else", () => {
    expect(isCoreRow(ID) && isCoreRow(`${ID}-a`)).toBe(true);
    expect(isCoreRow(`${KEY}-t1`) || isCoreRow(`${KEY}-t1-a`) || isCoreRow(`r-${ID}`) || isCoreRow(`${ID}-b`)).toBe(false);
  });

  // Item 221k: a lane the terminal helper keeps has its turns named by the core too, `cl-` and sixteen digits of the lane's record id.
  const LANE = "cl-f2b67f72a1d3ee5f-3";
  it("names a kept lane's turn's row, its kept answer included, by the core's id for it", () => {
    expect(activityIds([{ turn_id: LANE }])).toEqual([LANE]);
    expect(isCoreRow(LANE) && isCoreRow(`${LANE}-a`)).toBe(true);
    // the largest number the core gives, twenty digits, is still one
    expect(coreRowId("cl-f2b67f72a1d3ee5f-18446744073709551615")).toBe("cl-f2b67f72a1d3ee5f-18446744073709551615");
  });

  it("refuses every other shape of a kept lane's id", () => {
    const shapes = ["cl-f2b67f72a1d3ee5f-0", "cl-f2b67f72a1d3ee5f-03", "cl-F2B67F72A1D3EE5F-3", "cl-f2b67f72a1d3ee5-3", "cl-f2b67f72a1d3ee5fa-3", "cx-f2b67f72a1d3ee5f-3", "cl-f2b67f72a1d3ee5f-", "cl-f2b67f72a1d3ee5f-123456789012345678901", `${LANE}-a`, `r-${LANE}`];
    for (const v of shapes) expect(coreRowId(v)).toBeNull();
    expect(activityIds([{ turn_id: "cx-f2b67f72a1d3ee5f-3" }])).toEqual([`${KEY}-t1`]);
  });
});
