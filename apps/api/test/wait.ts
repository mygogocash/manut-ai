import { vi } from "vitest";

/// Polls an asynchronous workerd or WebSocket condition at a 5ms cadence instead of
/// Vitest's 50ms default, eliminating ~45ms of idle wait on each round trip without
/// weakening assertions or changing failure timeouts.
export function waitUntil<T>(
  callback: () => T | Promise<T>,
  options: { timeout?: number; interval?: number } = {},
): Promise<T> {
  return vi.waitFor(callback, { interval: 5, ...options });
}
