// "The window remembers the last page for the session only" (an edge case of the flow's Settings window, item 326). The page is the
// store's (`ui.settingsPage`), so a way in that names no page lands where the person was: ⌘, and the account menu's Settings item both
// call `openSettings()` with none. Nothing about the page is written to this computer, and the snapshot a restart opens from leaves
// Settings out (app/resume.ts: "places you pass through"), so the next session starts at General.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore, type BridgeLike } from "../../state/store";

const bridge = () => ({ request: vi.fn(async () => ({})) }) as unknown as BridgeLike;

afterEach(() => vi.unstubAllGlobals());

describe("the page the Settings window opens on", () => {
  it("is the one last used when the way in names none, and a link that names one wins and is remembered next", () => {
    const store = createStore(bridge());
    expect(store.getState().ui.settingsPage).toBe("general");
    store.actions.openSettings("voice");
    store.actions.closeSettings();
    store.actions.openSettings();
    expect(store.getState().ui).toMatchObject({ view: "settings", settingsPage: "voice" });
    store.actions.closeSettings();
    store.actions.openSettings("updates");
    store.actions.closeSettings();
    store.actions.openSettings();
    expect(store.getState().ui.settingsPage).toBe("updates");
  });

  it("is General again in the next session: the page is not written to this computer", () => {
    const writes: [string, string][] = [];
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: (k: string, v: string) => void writes.push([k, v]), removeItem: () => {} });
    const first = createStore(bridge());
    first.actions.openSettings("shortcuts");
    first.actions.closeSettings();
    expect(writes.filter(([, value]) => value.includes("shortcuts"))).toEqual([]);
    expect(createStore(bridge()).getState().ui.settingsPage).toBe("general");
  });
});
