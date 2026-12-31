// A refusal from an in-process or HTTP runtime host, shaped as the protocol's reply frame carries it.
// Lives outside `runtime/mock/` so the connected HTTP runtime (`runtime/http/*`) can throw and catch `OpError`
// without pulling the Practice-mode runtime into the main bundle.
export class OpError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** True ONLY when the runtime provably aborted or rejected a write BEFORE server execution
     *  (e.g. never sent or direct 401 on the first write). Never true after a write left and may have succeeded. */
    readonly unsent?: true,
  ) {
    super(message);
  }
}

/** The code of a write whose answer was lost or cannot be read: it may have been taken, so nobody may say that it was not. The store says
 *  such a message as one nobody knows of, and never as one that did not go (state/createStore.ts `Refusal`, item 383c3b). */
export const UNCONFIRMED = "unconfirmed";

const UNSENT_ERRORS = new WeakSet();

/** Marks a protocol error object as provably unsent before server execution without changing its enumerable shape. */
export function markUnsent<T extends object>(err: T): T {
  UNSENT_ERRORS.add(err);
  return err;
}

/** True ONLY when the runtime explicitly proved this error happened before server execution (never after a POST left). */
export function isUnsentError(err: unknown): boolean {
  return (typeof err === "object" && err !== null && UNSENT_ERRORS.has(err)) || (err instanceof OpError && err.unsent === true);
}
