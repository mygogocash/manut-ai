import { useCallback, useEffect, useRef, useState } from "react";
import type { ModelUsage, PilotApi, RoutinesView } from "../../api";
import { isAuthError } from "../words";
import type { Reading, ShopReading } from "./rows";

/// How many reads are on their way at once. A table of a few hundred shops needs a thousand reads, one pair for each, and sent
/// all at once they would crowd out the page's own requests and each other. Six is what a browser opens to one host anyway.
export const READ_CONCURRENCY = 6;
/// Everything on screen is read again this often while the page is in view, so the states are live. A round that has not
/// finished is not started again over itself.
export const REREAD_MS = 60_000;
/// A shop whose state or spend has not been read, or whose read failed, is asked again sooner than that: "Checking…" is a
/// state to get out of, and a banner that says it will be checked again on its own has to be true.
export const RECHECK_MS = 15_000;
/// Answers that arrive within this long of each other are drawn together, so a long table is not drawn once for every read.
const FLUSH_MS = 80;
/// A read that has not answered after this long is given up on: it is shown as one that could not be read, and its place goes to
/// the next read. The client has no way to take a request back, so it may still land later, and its answer is dropped. Without a
/// deadline, six requests that never came back would hold every place, and no Refresh, page or reconnect could read again until
/// the page was loaded afresh.
export const READ_TIMEOUT_MS = 30_000;

/// What a read that ran out of time failed with. It is not an `ApiError`, so it is never taken for the key being refused.
class ReadTimedOut extends Error {
  constructor() {
    super("read_timed_out");
  }
}

/// The read's own answer, or a failure when it has not come by `READ_TIMEOUT_MS`.
function withDeadline<T>(read: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ReadTimedOut()), READ_TIMEOUT_MS);
    read.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

type Pool = { inFlight: number; waiting: (() => void)[] };

/// The reads on their way, one pool for each API client. A round that is dropped for a new one (a Refresh, a page of a long table,
/// the browser back online) cannot take back the reads it already sent, so a limit kept by each round alone would let the new
/// round's six workers start on top of the old round's six, and one kept by each drawing of the page would let the menu's Shops
/// button do the same. Kept by client, the limit holds for everything that reads through it.
const pools = new WeakMap<PilotApi, Pool>();

function poolOf(api: PilotApi): Pool {
  let pool = pools.get(api);
  if (!pool) {
    pool = { inFlight: 0, waiting: [] };
    pools.set(api, pool);
  }
  return pool;
}

const PENDING: ShopReading = { usage: { status: "pending" }, routines: { status: "pending" } };

type Part = "usage" | "routines";
/// `all` reads every part again; `unread` only the parts that have no good answer.
type Mode = "all" | "unread";

/// When the newest good read of any of `tenants` came in, in epoch milliseconds, or null when none has. The caller names the shops it
/// draws, so a read of a shop that is not on screen (one a search filtered out, say) is never given as the time of what is.
export function newestReadAt(byTenant: ReadonlyMap<string, ShopReading>, tenants: readonly string[]): number | null {
  let newest: number | null = null;
  for (const tenant of tenants) {
    const entry = byTenant.get(tenant);
    for (const reading of entry ? [entry.usage, entry.routines] : []) {
      if (reading.status === "ok" && (newest === null || reading.at > newest)) newest = reading.at;
    }
  }
  return newest;
}

export type ShopReadings = {
  byTenant: ReadonlyMap<string, ShopReading>;
  /// Reads everything on screen again now.
  reload: () => void;
  /// An answer refused the operator key or the staff sign-in: nothing more is drawn from what the API sends.
  refused: boolean;
};

/// Each of `tenants`' model spend and routines, read a few at a time, and told apart as pending, answered and failed. The rows
/// show each as it comes in, so a slow shop never holds up another. Only the parts with no good answer are read when the
/// tenants change; `reload`, the timer and coming back online read all of them again. While `paused` (offline) nothing is
/// read, and what was read stays as it is: that is the frozen table. A read that fails replaces the answer before it, so a
/// failure is shown as one and never as the last good figure.
export function useShopReadings(api: PilotApi, tenants: readonly string[], paused: boolean): ShopReadings {
  const [byTenant, setByTenant] = useState<ReadonlyMap<string, ShopReading>>(() => new Map());
  const [refused, setRefused] = useState(false);
  const [tick, setTick] = useState(0);
  const latest = useRef(byTenant);
  latest.current = byTenant;
  const nextMode = useRef<Mode>("unread");
  const wasPaused = useRef(false);
  const key = tenants.join("\n");

  const reload = useCallback(() => {
    nextMode.current = "all";
    setTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (paused) {
      wasPaused.current = true;
      return;
    }
    if (key === "") return;
    const wanted = key.split("\n");
    const firstMode: Mode = wasPaused.current ? "all" : nextMode.current;
    wasPaused.current = false;
    nextMode.current = "unread";

    let cancelled = false;
    let running = false;
    let queued: Mode | null = null;
    let buffer: ((draft: Map<string, ShopReading>) => void)[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      clearTimeout(flushTimer);
      flushTimer = undefined;
      if (cancelled || buffer.length === 0) return;
      const batch = buffer;
      buffer = [];
      setByTenant((current) => {
        const draft = new Map(current);
        for (const apply of batch) apply(draft);
        return draft;
      });
    };
    const record = (apply: (draft: Map<string, ShopReading>) => void) => {
      if (cancelled) return;
      buffer.push(apply);
      flushTimer ??= setTimeout(flush, FLUSH_MS);
    };

    const readUsage = async (tenant: string) => {
      let reading: Reading<ModelUsage>;
      try {
        reading = { status: "ok", value: await withDeadline(api.getModelUsage(tenant)), at: Date.now() };
      } catch (error) {
        if (!cancelled && isAuthError(error)) setRefused(true);
        reading = { status: "failed", error };
      }
      record((draft) => draft.set(tenant, { ...(draft.get(tenant) ?? PENDING), usage: reading }));
    };
    const readRoutines = async (tenant: string) => {
      let reading: Reading<RoutinesView>;
      try {
        reading = { status: "ok", value: await withDeadline(api.getRoutines(tenant)), at: Date.now() };
      } catch (error) {
        if (!cancelled && isAuthError(error)) setRefused(true);
        reading = { status: "failed", error };
      }
      record((draft) => draft.set(tenant, { ...(draft.get(tenant) ?? PENDING), routines: reading }));
    };

    const jobsFor = (mode: Mode): (() => Promise<void>)[] =>
      wanted.flatMap((tenant) => {
        const entry = latest.current.get(tenant) ?? PENDING;
        const parts: Part[] = (["usage", "routines"] as const).filter((part) => mode === "all" || entry[part].status !== "ok");
        return parts.map((part) => (part === "usage" ? () => readUsage(tenant) : () => readRoutines(tenant)));
      });

    // A place among the reads on their way, waited for in the order asked. A waiter that is woken checks again, since a read may
    // have taken the place in between, and a worker that gets one when its round is over gives it straight back.
    const pool = poolOf(api);
    const acquire = async () => {
      while (pool.inFlight >= READ_CONCURRENCY) await new Promise<void>((resolve) => pool.waiting.push(resolve));
      pool.inFlight += 1;
    };
    const release = () => {
      pool.inFlight -= 1;
      pool.waiting.shift()?.();
    };

    const round = async (mode: Mode) => {
      const jobs = jobsFor(mode);
      let at = 0;
      const worker = async () => {
        while (at < jobs.length && !cancelled) {
          await acquire();
          if (cancelled || at >= jobs.length) {
            release();
            return;
          }
          const job = jobs[at++]!;
          try {
            await job();
          } finally {
            release();
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, jobs.length) }, worker));
      flush();
    };

    /// A timer's round that finds one still running is dropped; a person's Refresh waits its turn.
    const start = async (mode: Mode, wait: boolean): Promise<void> => {
      if (running) {
        if (wait) queued = queued === "all" || mode === "all" ? "all" : mode;
        return;
      }
      running = true;
      try {
        await round(mode);
      } finally {
        running = false;
      }
      if (!cancelled && queued) {
        const again = queued;
        queued = null;
        await start(again, true);
      }
    };

    void start(firstMode, true);
    const visible = () => document.visibilityState !== "hidden";
    const reread = setInterval(() => {
      if (visible()) void start("all", false);
    }, REREAD_MS);
    const recheck = setInterval(() => {
      if (visible()) void start("unread", false);
    }, RECHECK_MS);
    return () => {
      cancelled = true;
      clearInterval(reread);
      clearInterval(recheck);
      clearTimeout(flushTimer);
    };
  }, [api, key, paused, tick]);

  return { byTenant, reload, refused };
}
