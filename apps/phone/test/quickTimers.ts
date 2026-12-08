// Shared timer helpers for phone tests that mount Practice mode's pretend Mac (`practiceBackend`): the pretend Mac's own
// simulated delays (pairing 400 ms + 300 ms, connect 300 ms, request 200 ms, journal 150 ms) run immediately as a 0 ms
// macrotask, while the phone client keeps real `systemTimers` so client-side schedules (`SLOW_MS` 3 s, `LIST_MS` 5 s,
// `CLEAR_MS` 15 min) stay identical to a real device and never spin-poll during tests.
import { systemTimers, type MacBackend, type Timers } from "@manut/machine-client";

/** Runs every pretend-Mac simulated wait on the next macrotask turn instead of burning wall-clock milliseconds. */
export const quickTimers: Timers = {
  set: (run) => setTimeout(run, 0),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Restores real `systemTimers` on the `MacBackend` handed to `PhoneFrame`, `MacTab`, or `Machines` after giving `quickTimers` to `practiceBackend`. */
export const withNormalTimers = (backend: MacBackend): MacBackend => ({ ...backend, timers: systemTimers });
