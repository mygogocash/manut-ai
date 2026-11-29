import type { LaneRow } from "./Lanes";
import { bucketLanes } from "./switcherCycle";

export const BOARD_COLUMNS = ["needs", "unseen", "working", "checked", "review", "merged", "removed"] as const;
export type BoardColumn = typeof BOARD_COLUMNS[number];
export interface BoardGroup { column: BoardColumn; rows: LaneRow[] }

/** The switcher's priority and recency stay authoritative; only its resting lanes split by request state. */
export function boardColumns(rows: readonly LaneRow[]): BoardGroup[] {
  const groups: BoardGroup[] = BOARD_COLUMNS.map(column => ({ column, rows: [] }));
  for (const group of bucketLanes(rows)) for (const row of group.rows) {
    const column = group.bucket !== "recent" ? group.bucket : row.merged ? "merged" : row.pull ? "review" : "checked";
    groups.find(g => g.column === column)!.rows.push(row);
  }
  return groups;
}

/** Arrows move focus only, skipping empty columns and retaining the nearest row in the next one. */
export function boardNeighbor(groups: readonly BoardGroup[], id: string, key: string): string | null {
  const col = groups.findIndex(g => g.rows.some(r => r.id === id));
  if (col < 0) return null;
  const index = groups[col].rows.findIndex(r => r.id === id);
  if (key === "ArrowUp" || key === "ArrowDown") return groups[col].rows[index + (key === "ArrowUp" ? -1 : 1)]?.id ?? id;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  const step = key === "ArrowLeft" ? -1 : 1;
  for (let c = col + step; c >= 0 && c < groups.length; c += step) {
    if (groups[c].rows.length) return groups[c].rows[Math.min(index, groups[c].rows.length - 1)].id;
  }
  return id;
}
