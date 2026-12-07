/// Runs a real workerd fixed-window rate-limit check, repeating once if the first
/// attempt did not reach the limit because the wall clock crossed a 60-second
/// epoch boundary (`Math.floor(Date.now() / (period * 1000))` in Miniflare's
/// `RateLimiterObject`).
///
/// The caller must allocate a fresh rate-limit key inside `run` (for example a
/// new IPv6 `/64` or a new signed-in person) and consume or cancel every response
/// body so an attempt that rolled over never pollutes the retry or leaks I/O.
/// Two sub-second attempts cannot both cross a 60-second boundary, while a real
/// limiter regression fails on both attempts and still fails the caller's assertions.
export async function withinRateLimitWindow<T>(
  run: () => Promise<T>,
  hitLimit: (result: T) => boolean,
): Promise<T> {
  const first = await run();
  if (hitLimit(first)) return first;
  return run();
}
