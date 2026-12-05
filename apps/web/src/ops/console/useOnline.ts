import { useEffect, useState } from "react";

/// Whether the browser says it has a network, kept current while the page is open. It cannot say the API is reachable: a read
/// that fails while this says online is the error state's (a banner with Try again), and this is only the offline one, which
/// the person can see on their own device. A browser with no way to tell is taken to be online, so a console is never frozen
/// by a guess.
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    // The network may have changed between the first render and this effect.
    setOnline(navigator.onLine !== false);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}
