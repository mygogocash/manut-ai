import { useCallback, useEffect, useRef, useState } from "react";

/// `loadedAt` is when `data` was last read well, in epoch milliseconds, or null before the first good read. A read that fails
/// after a good one leaves `data` and `loadedAt` as they were, so a screen can say "last loaded 14:02" beside what it could not
/// refresh, and never present old figures as new.
export type Loaded<T> = { data: T | null; error: unknown; loading: boolean; loadedAt: number | null; reload: () => void };

type State<T> = { data: T | null; error: unknown; loading: boolean; loadedAt: number | null; key: string };

/// Runs `load` whenever `key` changes or `reload` is called. A new key clears the old data at once, so one
/// shop's messages never show under another shop's name. `null` loads nothing.
export function useLoad<T>(load: (() => Promise<T>) | null, key: string): Loaded<T> {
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
    run().then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false, loadedAt: Date.now(), key });
      },
      (error: unknown) => {
        if (!cancelled) setState((current) => ({ ...current, error, loading: false }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const current = state.key === key ? state : { data: null, error: null, loading: load !== null, loadedAt: null };
  return { data: current.data, error: current.error, loading: current.loading, loadedAt: current.loadedAt, reload };
}
