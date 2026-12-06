import { formatClock } from "../../format";
import { consoleStrings } from "./strings";

/// A time of day, as the console says it: in the banner and in the line that says when a list last loaded.
export function clockOf(ms: number): string {
  return formatClock(new Date(ms).toISOString());
}

/// What the offline banner says: the time of the newest good read of anything on the page, or that nothing was read yet. Each time
/// is a read's, in epoch milliseconds, and null (or 0) is no read, so a page says only what it has: the Shops page gives its
/// list's, its shops' and its gate's, and a shop's page gives its own three, never the table's.
export function offlineText(...readAt: (number | null)[]): string {
  const asOf = Math.max(0, ...readAt.map((at) => at ?? 0));
  return asOf > 0 ? consoleStrings.offline.asOf(clockOf(asOf)) : consoleStrings.offline.nothingLoaded;
}
