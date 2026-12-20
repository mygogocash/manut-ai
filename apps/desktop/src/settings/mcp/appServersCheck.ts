// Format-check state machine for Manut AI's MCP server form (UX U05, docs/mcp-servers.md).
//
// Each state carries the `formGen` it belongs to. Every form edit, server switch, project change, close, or unmount
// increments `formGen` and returns to `idle`, so a late answer from an earlier draft can never vouch for the edited
// server. A check that does not answer within `CHECK_TIMEOUT_MS` transitions to `failed`, and the busy flag is always
// cleared in `finally`.
import type { CheckOutcome, Refusal } from "./appServersShell";

/** Wait cap before an unanswered format check transitions to `failed`. */
export const CHECK_TIMEOUT_MS = 10_000;

export type CheckState =
  | { kind: "idle"; gen: number }
  | { kind: "checking"; gen: number }
  | { kind: "passed"; gen: number }
  | { kind: "refused"; gen: number; refusal: Refusal }
  | { kind: "failed"; gen: number };

export interface FormatChecker {
  /** Monotonic generation of the open form; increments on every edit, server switch, close, and unmount. */
  readonly formGen: number;
  /** Current check state, tagged with the generation it applies to. */
  readonly state: CheckState;
  /** Whether a check for the current generation is in flight; cleared in `finally`. */
  readonly busy: boolean;
  /** Increment `formGen`, cancel any pending timer, clear busy, and reset to `idle`. */
  invalidate(): CheckState;
  /** Run one format check for the current `formGen`. Drops any result that arrives after `formGen` moved on. */
  run(check: () => Promise<CheckOutcome>): Promise<CheckState>;
}

type Settled = { kind: "outcome"; outcome: CheckOutcome } | { kind: "failed" } | { kind: "cancelled" };

/** Creates a stateful format-check runner backed by plain fields (held in a React ref so closures never read stale state). */
export function createFormatChecker(onChange?: (state: CheckState) => void): FormatChecker {
  let formGen = 0;
  let state: CheckState = { kind: "idle", gen: 0 };
  let busy = false;
  let activeCancel: (() => void) | null = null;

  const publish = (next: CheckState): CheckState => {
    state = next;
    onChange?.(next);
    return next;
  };

  return {
    get formGen() {
      return formGen;
    },
    get state() {
      return state;
    },
    get busy() {
      return busy;
    },
    invalidate(): CheckState {
      formGen += 1;
      busy = false;
      activeCancel?.();
      activeCancel = null;
      return publish({ kind: "idle", gen: formGen });
    },
    async run(check: () => Promise<CheckOutcome>): Promise<CheckState> {
      // Ignore duplicate clicks while a check for this exact generation is already running.
      if (busy) return state;
      const gen = formGen;
      busy = true;
      publish({ kind: "checking", gen });

      let timer: ReturnType<typeof setTimeout> | null = null;
      let stop: (() => void) | null = null;
      const cancel = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        stop?.();
        stop = null;
      };
      activeCancel = cancel;

      const timeout = new Promise<Settled>((resolve) => {
        stop = () => resolve({ kind: "cancelled" });
        timer = setTimeout(() => {
          timer = null;
          stop = null;
          resolve({ kind: "failed" });
        }, CHECK_TIMEOUT_MS);
      });

      // Attach both branches so a rejected or late-throwing check never turns into an unhandled rejection.
      const request = Promise.resolve()
        .then(check)
        .then(
          (outcome): Settled => ({ kind: "outcome", outcome }),
          (): Settled => ({ kind: "failed" }),
        );

      try {
        const settled = await Promise.race([request, timeout]);
        if (gen !== formGen || settled.kind === "cancelled") return state;
        if (settled.kind === "failed") {
          return publish({ kind: "failed", gen });
        }
        if (settled.outcome.ok) {
          return publish({ kind: "passed", gen });
        }
        const { refusal } = settled.outcome;
        // A lookup or bridge failure says nothing about the fields. Save's keychain warning implies a possible write.
        if (refusal.field === "form" && (refusal.why === "keychain" || refusal.why === "failed")) {
          return publish({ kind: "failed", gen });
        }
        return publish({ kind: "refused", gen, refusal });
      } finally {
        cancel();
        if (activeCancel === cancel) activeCancel = null;
        if (gen === formGen) busy = false;
      }
    },
  };
}
