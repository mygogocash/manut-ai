// The job progress bar (item 281b): a hairline track with one fill. The fill grows once when the bar first appears
// (the Motion board's Fill, `--anim-fill`) and afterwards only glides to its new width. It is never remounted for a new
// value, so the fill does not restart, and with Reduce Motion on the global rule in theme/motion.css lands it at once.
// Only work in progress may loop (docs/motion.md), and this bar shows how far work has come, so it never loops.

export interface ProgressProps {
  /** how many parts are done */
  done: number;
  /** how many parts there are; the bar is not drawn when there are none */
  total: number;
  /** what is being counted, read out for the bar */
  label: string;
  testId?: string;
}

/** The share done, 0 to 1, whatever the numbers: never below 0 or above 1, and 0 when there is nothing to count. */
export function progressShare(done: number, total: number): number {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(1, Math.max(0, done / total));
}

export function Progress({ done, total, label, testId }: ProgressProps) {
  if (!(total > 0)) return null;
  const share = progressShare(done, total);
  const now = Math.round(share * total);
  return (
    <div className="ui-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={now} data-testid={testId}>
      <i style={{ width: `${Math.round(share * 100)}%` }} />
    </div>
  );
}
