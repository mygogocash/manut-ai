import type { ReadOptions } from "../../api";

/// A read that has not answered after this long is given up on: it is shown as one that could not be read, its request is taken
/// back (aborted), and its place goes to the next read. Without a deadline, six requests that never came back would hold every
/// place of the Shops table, and no Refresh, page or reconnect could read again until the page was loaded afresh; a shop's page would
/// say "Loading" for ever, and keep Pause off for ever after a pause that failed; and without taking the request back, a hung API
/// would collect one more request in the browser at every recheck.
///
/// The send of the owner's card again (`WaitingReplies`) is given the same time. The API bounds its own push to LINE at 15 s
/// (`PUSH_TIMEOUT_MS`, apps/api/src/connectors/line.ts) and answers a push that ran out as a card that is `unknown`, so this is twice
/// that: the API's own answer normally comes first, and the deadline is for a call that gets none at all.
export const READ_TIMEOUT_MS = 30_000;

/// What a read, or the send of the owner's card again, that ran out of time failed with. It is not an `ApiError`, so it is never taken
/// for the key being refused.
export class ReadTimedOut extends Error {
  constructor() {
    super("read_timed_out");
  }
}

/// The reads that one drawing of a page has on their way, each with the means to take it back, so the page can take them all back
/// at once when it drops them.
export type Flight = Set<AbortController>;

/// The read's own answer, or a failure when it has not come by `READ_TIMEOUT_MS`, and then the request is aborted: a hung API does not
/// keep a connection of the browser's for an answer nobody will use, and a late answer is never heard of. The deadline is kept here,
/// not in the API client, since the client is every page's and some of its requests rightly take longer. A read that cannot be taken
/// back (it ignores the signal it is given) is still given up on: its answer is just not waited for. `flight`, when given, holds the
/// read's controller for as long as the read is on its way.
export function withDeadline<T>(read: (options: ReadOptions) => Promise<T>, flight?: Flight): Promise<T> {
  const controller = new AbortController();
  flight?.add(controller);
  return new Promise<T>((resolve, reject) => {
    const over = () => {
      clearTimeout(timer);
      flight?.delete(controller);
    };
    const timer = setTimeout(() => {
      over();
      controller.abort();
      reject(new ReadTimedOut());
    }, READ_TIMEOUT_MS);
    let started: Promise<T>;
    try {
      started = read({ signal: controller.signal });
    } catch (error) {
      over();
      reject(error);
      return;
    }
    started.then(
      (value) => {
        over();
        resolve(value);
      },
      (error: unknown) => {
        over();
        reject(error);
      },
    );
  });
}
