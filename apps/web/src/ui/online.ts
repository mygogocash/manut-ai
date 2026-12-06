import { useEffect, useState } from "react";

/// Whether the phone says it is online, kept current. It is what the browser knows, which is not what the network will do:
/// a page that is online can still fail to reach Manut AI, and says so when a request does. Offline is the one case a page can
/// know before it asks, so a button that would need the network is switched off, with the reason beside it, instead of
/// failing when it is pressed. The owner's app (`/app/`) and the pages a link opens both read it here.
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
