// The phone's non-secret preferences (item 335c's store), as a view reads them (item 339): the snapshot, kept current as the
// store changes, and a way to change it. A host that gives no store (a test, a tour) gets one in memory for as long as the
// view is drawn, so a pin still works while it is open and is simply not kept.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useMobileHost } from "../host";
import { createMemoryPrefsStore, type MobilePrefs, type MobilePrefsPatch, type MobilePrefsStore } from "../prefsSchema";

export function usePrefs(): { prefs: MobilePrefs; update: (patch: MobilePrefsPatch) => void; store: MobilePrefsStore } {
  const given = useMobileHost().prefs;
  const own = useRef<MobilePrefsStore | null>(null);
  if (!given && !own.current) own.current = createMemoryPrefsStore();
  const store = (given ?? own.current)!;
  // Read what the device kept, once per store. `load` never writes back, so a default session writes nothing.
  useEffect(() => {
    void store.load();
  }, [store]);
  const prefs = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { prefs, update: (patch) => void store.update(patch), store };
}
