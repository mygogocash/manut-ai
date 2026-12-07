// A replay entry is retired by a write only when no removal still queued behind that write can erase the document it saved
// (item crfh, CodeRabbit on #616). Otherwise an accepted update vanished across an intervening reset and a load.
import { describe, expect, it } from "vitest";
import { createMobilePrefsStore, memoryPrefsBacking } from "../src/prefsSchema";

describe("a write, a reset and a load queued together", () => {
  it("keeps an update made while the load was queued, though the first write saved it and the reset then erased it", async () => {
    const backing = memoryPrefsBacking();
    // An async-only backing: no synchronous first read, so the store is not hydrated until load runs.
    const asyncOnly = { read: backing.read, write: backing.write, remove: backing.remove };
    const store = createMobilePrefsStore(asyncOnly);
    await store.load();
    // No await between the calls: the write, the removal and the load are queued in this order, then the last update.
    const first = store.update({ theme: "dark" });
    const reset = store.reset();
    const loading = store.load();
    const last = store.update({ textSize: "large" });
    await Promise.all([first, reset, loading, last]);
    expect(store.get().textSize).toBe("large");
    // Storage agrees with memory: the next read finds the update, whichever write held it last.
    const again = createMobilePrefsStore({ read: backing.read, write: backing.write, remove: backing.remove });
    await again.load();
    expect(again.get().textSize).toBe(store.get().textSize);
  });

  it("still retires the entries of a write that no removal follows, so a later load does not replay them over newer state", async () => {
    const backing = memoryPrefsBacking();
    const store = createMobilePrefsStore({ read: backing.read, write: backing.write, remove: backing.remove });
    const loading = store.load();
    const first = store.update({ theme: "dark" });
    await Promise.all([loading, first]);
    await store.update({ theme: "light" });
    await store.load();
    expect(store.get().theme).toBe("light");
  });
});
