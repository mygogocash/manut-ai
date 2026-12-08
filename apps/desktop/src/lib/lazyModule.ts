// One dynamic import that can be waited on, read at once when it has landed, and tried again when it failed. A failed
// import is forgotten (never cached as a permanent rejection), so a retry really asks again. `useLazyModule` is the
// React side: it re-renders when the module arrives and never sets state after the component is gone.
import { useCallback, useEffect, useState } from "react";

export interface LazyModule<T> {
  /** The module if it has loaded, else null: a component that renders after a first load shows the real thing at once. */
  peek(): T | null;
  /** Load it (once at a time); a failure rejects and leaves the next call free to try again. */
  load(): Promise<T>;
}

export function lazyModule<T>(importer: () => Promise<T>): LazyModule<T> {
  let mod: T | null = null;
  let inflight: Promise<T> | null = null;
  return {
    peek: () => mod,
    load() {
      if (mod) return Promise.resolve(mod);
      inflight ??= importer().then(
        (m) => ((mod = m), (inflight = null), m),
        (e: unknown) => {
          inflight = null;
          throw e;
        },
      );
      return inflight;
    },
  };
}

export type LazyState<T> = { state: "ready"; mod: T } | { state: "loading" } | { state: "failed"; retry: () => void };

export function useLazyModule<T>(lazy: LazyModule<T>): LazyState<T> {
  const [, bump] = useState(0);
  const [failed, setFailed] = useState(false);
  const mod = lazy.peek();
  // a failure is shown until the next try starts; `attempt` counts tries so the effect runs again on a retry
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (lazy.peek()) return;
    let live = true;
    lazy.load().then(
      () => live && bump((n) => n + 1),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [lazy, attempt]);
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((n) => n + 1);
  }, []);
  if (mod) return { state: "ready", mod };
  return failed ? { state: "failed", retry } : { state: "loading" };
}
