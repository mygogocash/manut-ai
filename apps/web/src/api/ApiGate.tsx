import { useEffect, useState, type ReactNode } from "react";
import { createPracticeApi, liveApiSetup, type ApiSetup } from "./index";

/// What the gate says while practice mode's chunk loads, and when it cannot. English as every table of the web app is for
/// now (src/ErrorBoundary.tsx). Practice mode is the dev and demo build's; the deployed build is live and never shows these.
export const GATE_WORDS = {
  loading: "Loading the sample data",
  failed: "The sample data could not be loaded. Check your connection, then try again. If it keeps failing, reload the page.",
  retry: "Try again",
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

function PracticeGate({ children }: { children: (setup: ApiSetup) => ReactNode }) {
  const [loaded, setLoaded] = useState<ApiSetup | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // Each attempt owns its flag, and its cleanup (a retry or an unmount) drops that attempt's late answer.
    let current = true;
    setFailed(false);
    createPracticeApi().then(
      (api) => {
        if (current) setLoaded(api);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  if (loaded) return <>{children(loaded)}</>;
  if (failed) {
    return (
      <main className="page" role="alert" style={{ padding: 16 }}>
        <p>{GATE_WORDS.failed}</p>
        <button type="button" className="btn" style={{ minHeight: 44 }} onClick={() => setAttempt((n) => n + 1)}>
          {GATE_WORDS.retry}
        </button>
      </main>
    );
  }
  return (
    <main className="page" role="status" style={{ padding: 16 }}>
      <p className="hint">{GATE_WORDS.loading}</p>
    </main>
  );
}
