import { useCallback, useEffect, useRef, useState } from "react";

/// `loadedAt` is when `data` was last read well, in epoch milliseconds, or null before the first good read. A read that fails
/// after a good one leaves `data` and `loadedAt` as they were, so a screen can say "last loaded 14:02" beside what it could not
/// refresh, and never present old figures as new.
export type Loaded<T> = { data: T | null; error: unknown; loading: boolean; loadedAt: number | null; reload: () => void };

type State<T> = { data: T | null; error: unknown; loading: boolean; loadedAt: number | null; key: string };

/// Runs `load` whenever `key` changes or `reload` is called. A new key clears the old data at once, so one
/// shop's messages never show under another shop's name. `null` loads nothing.
///
/// `hold` is for a page that says it is frozen, as the console does while the browser is offline: it keeps what it has on screen
/// and nothing moves under the reader. A held hook starts no read, and drops the answer or the failure of a read that was already
/// on its way when the hold began, since that read is the offline page's own noise. When the hold ends it reads once more, so the
/// page catches up with whatever it missed.
export function useLoad<T>(load: (() => Promise<T>) | null, key: string, options: { hold?: boolean } = {}): Loaded<T> {
  const hold = options.hold === true;
  const [state, setState] = useState<State<T>>({
    data: null,
    error: null,
    loading: load !== null,
    loadedAt: null,
    key,
  });
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const wasHeld = useRef(false);

  useEffect(() => {
    const run = loadRef.current;
    if (!run) {
      setState({ data: null, error: null, loading: false, loadedAt: null, key });
      return;
    }
    let cancelled = false;
    setState((current) =>
      current.key === key ? { ...current, loading: true } : { data: null, error: null, loading: true, loadedAt: null, key },
    );
    // Held: nothing is asked now, and letting go of the hold asks (below).
    if (holdRef.current) return;
    run().then(
      (data) => {
        if (!cancelled && !holdRef.current) setState({ data, error: null, loading: false, loadedAt: Date.now(), key });
      },
      (error: unknown) => {
        if (!cancelled && !holdRef.current) setState((current) => ({ ...current, error, loading: false }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  useEffect(() => {
    if (hold) {
      wasHeld.current = true;
      return;
    }
    if (wasHeld.current) {
      wasHeld.current = false;
      setTick((n) => n + 1);
    }
  }, [hold]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const current = state.key === key ? state : { data: null, error: null, loading: load !== null, loadedAt: null };
  return { data: current.data, error: current.error, loading: current.loading, loadedAt: current.loadedAt, reload };
}
