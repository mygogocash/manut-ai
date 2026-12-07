import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPracticeApi, liveApiSetup, type ApiSetup } from "./index";

/// What the gate says while practice mode's chunk loads, and when it cannot. English as every table of the web app is for
/// now (src/ErrorBoundary.tsx). Practice mode is the dev and demo build's; the deployed build is live and never shows these.
export const GATE_WORDS = {
  loading: "Loading the sample data",
  failed: "The sample data could not be loaded. Check your connection, then try again. If it keeps failing, reload the page.",
  retry: "Try again",
  reload: "Reload the page",
} as const;

/// Hands `children` the API a page runs on. A given `setup` (a test's) and the live API are at hand at once, so the pages
/// draw in the first frame as they always did. Practice mode's API lives in a chunk of its own, so the gate fetches it
/// first, with a loading line while it comes and a readable error with a retry if it fails.
export function ApiGate({ setup, children }: { setup?: ApiSetup; children: (setup: ApiSetup) => ReactNode }) {
  // Chosen once: the origin is a build-time value, so it cannot change under a mounted page.
  const [ready] = useState<ApiSetup | undefined>(() => setup ?? liveApiSetup());
  if (ready) return <>{children(ready)}</>;
  return <PracticeGate>{children}</PracticeGate>;
}

/// After this many failed attempts in a row, a retry cannot help: a browser may keep a failed module fetch for the page's
/// life, so the next step offered is a reload.
const RELOAD_AFTER_FAILURES = 2;

function PracticeGate({ children }: { children: (setup: ApiSetup) => ReactNode }) {
  const [loaded, setLoaded] = useState<ApiSetup | undefined>(undefined);
  const [failures, setFailures] = useState(0);
  const [attempt, setAttempt] = useState(0);
  // One element lives through loading and failure, so the focused Retry button's removal has somewhere for focus to go.
  const hostRef = useRef<HTMLElement>(null);
  // Whether the gate's `main` held focus when the load succeeded, read before it is removed (a ref, so no closure reads an old value).
  const ownedFocus = useRef(false);
  useEffect(() => {
    if (!loaded || !ownedFocus.current) return;
    ownedFocus.current = false;
    // The gate's `main` is gone, so focus would fall to the document. The loaded page's first `main` takes it instead,
    // unless the page already put focus somewhere (an `autoFocus` field), which is kept.
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    const target = document.querySelector<HTMLElement>("main");
    if (!target) return;
    if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, [loaded]);
  useEffect(() => {
    // Each attempt owns its flag, and its cleanup (a retry or an unmount) drops that attempt's late answer.
    let current = true;
    createPracticeApi().then(
      (api) => {
        if (!current) return;
        ownedFocus.current = hostRef.current !== null && document.activeElement === hostRef.current;
        setLoaded(api);
      },
      () => {
        if (current) setFailures((n) => n + 1);
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  if (loaded) return <>{children(loaded)}</>;
  // A failure is counted per attempt, so it is the current one's while `failures` has caught up with `attempt`.
  const failed = failures > attempt;
  const reload = failures >= RELOAD_AFTER_FAILURES;
  const onAgain = () => {
    // Focus moves first, then the state changes (the button is about to leave).
    hostRef.current?.focus();
    if (reload) window.location.reload();
    else setAttempt((n) => n + 1);
  };
  return (
    <main className="page" ref={hostRef} tabIndex={-1} style={{ padding: 16 }}>
      <p className={failed ? undefined : "hint"} role="status">
        {failed ? GATE_WORDS.failed : GATE_WORDS.loading}
      </p>
      {failed ? (
        <button type="button" className="btn" style={{ minHeight: 44 }} onClick={onAgain}>
          {reload ? GATE_WORDS.reload : GATE_WORDS.retry}
        </button>
      ) : null}
    </main>
  );
}
