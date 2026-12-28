// A refusal from an in-process or HTTP runtime host, shaped as the protocol's reply frame carries it.
// Lives outside `runtime/mock/` so the connected HTTP runtime (`runtime/http/*`) can throw and catch `OpError`
// without pulling the Practice-mode runtime into the main bundle.
export class OpError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The code of a write whose answer was lost or cannot be read: it may have been taken, so nobody may say that it was not. The store says
 *  such a message as one nobody knows of, and never as one that did not go (state/createStore.ts `Refusal`, item 383c3b). */
export const UNCONFIRMED = "unconfirmed";
