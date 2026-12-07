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
