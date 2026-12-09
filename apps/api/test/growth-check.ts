/// Proves how a read grows with its input without a limit in milliseconds, which a loaded machine breaks (the old check,
/// `< 1000` for 40,000 characters, failed 11 times in 20 runs under load). The same work is timed at a size and at four times
/// that size, each the fastest of several rounds with the two sizes interleaved, so a pause from load hits both alike and the
/// fastest round of each has none of it. Linear work grows about 4 times, quadratic about 16 and cubic about 64, so a ceiling
/// between two of them tells them apart on any machine. No absolute time is compared. The clock ticks in whole milliseconds,
/// so `reps` repeats the work inside each timing.
///
/// A burst of load can still land on the large timing of every round of one attempt (9 Dec 2026: a ratio over 10 in the
/// full parallel suite while the file passed alone). So the check is made again, up to `GROWTH_ATTEMPTS` times, and fails only
/// when every attempt is over the ceiling. Quadratic work is over 10 on every attempt, at about 16, because the cost is in
/// the work and not in the machine; a spike is over it on one attempt in a row, rarely on three. The first attempt that is
/// under the ceiling ends the check, so a quiet machine pays for one.
export const GROWTH_BASE = 2500;
export const GROWTH_ROUNDS = 7;
export const GROWTH_ATTEMPTS = 3;

/// The ratio of the work's fastest time at four times the base size to its fastest time at the base size, from one attempt.
export function growthRatio(work: (n: number) => unknown, reps = 1, base = GROWTH_BASE): number {
  const timed = (n: number) => {
    const started = performance.now();
    for (let i = 0; i < reps; i++) work(n);
    return performance.now() - started;
  };
  work(base);
  let small = Infinity;
  let large = Infinity;
  for (let round = 0; round < GROWTH_ROUNDS; round++) {
    small = Math.min(small, timed(base));
    large = Math.min(large, timed(base * 4));
  }
  // A fast small run can still round to 0 on the clock, which would make any growth look infinite.
  return large / Math.max(small, 1);
}

/// The ratios of each attempt made, stopping at the first under `max`. Returned so a test of this helper can say what it saw.
export function growthAttempts(max: number, work: (n: number) => unknown, reps = 1, base = GROWTH_BASE): number[] {
  const ratios: number[] = [];
  for (let attempt = 0; attempt < GROWTH_ATTEMPTS; attempt++) {
    const ratio = growthRatio(work, reps, base);
    ratios.push(ratio);
    if (ratio < max) break;
  }
  return ratios;
}

/// Throws when the work grew by `max` or more on every attempt. The message carries each ratio, so a failure shows whether
/// it was steadily over (real growth) or only just.
export function expectGrowthBelow(max: number, work: (n: number) => unknown, reps = 1): void {
  const ratios = growthAttempts(max, work, reps);
  if (ratios[ratios.length - 1]! >= max) {
    throw new Error(`growth for 4x the input was ${ratios.map((r) => r.toFixed(1)).join(", ")} on ${ratios.length} attempts; the ceiling is ${max}`);
  }
}

/// The time a test holding growth checks may take, for the slowest CI runner under load: one check is about 0.3 s alone, and
/// the 12 in one test, each made up to `GROWTH_ATTEMPTS` times, stay well inside a minute even at ten times that.
export const GROWTH_TIMEOUT_MS = 60_000;
