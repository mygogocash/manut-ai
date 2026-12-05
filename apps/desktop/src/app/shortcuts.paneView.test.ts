// The lane pane's keys in each view of Kit's work (item 251b). The developer's view has a pane, and its four keys fold it and pick its chips.
// The owner's view draws none, so the keys have nothing to show: they are left alone, as they are in a terminal, and set nothing that would
// be waiting for the person in the other view (a pane folded or a chip chosen without being seen).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetCodeView, setCodeView } from "../code/codeView";
import { forgetPane, paneState, paneView } from "../code/paneState";
import { getSessions } from "../sessions/sessions";
import { createStore, type BridgeLike, type Store } from "../state/store";
import { defaultKeys, forgetKeys, type KeyAction } from "./keys";
import { onShortcutKey } from "./shortcuts";

const fixture = vi.hoisted(() => ({ store: null as unknown as Store }));
vi.mock("../state/store", async (original) => ({ ...(await original<typeof import("../state/store")>()), getStore: () => fixture.store }));

const LANE = "agent:lane-1";
const PANE_KEYS = ["pane", "pane-diff", "pane-preview", "pane-tests"] as const satisfies readonly KeyAction[];

/** A press of the key the app gives `action` by default on a Mac. */
function press(action: KeyAction) {
  const c = defaultKeys(true)[action][0];
  const letter = /^Key([A-Z])$/.exec(c.code)?.[1]?.toLowerCase();
  const e = { key: letter ?? c.code, code: c.code, metaKey: c.meta, ctrlKey: c.ctrl, altKey: c.alt, shiftKey: c.shift, repeat: false, defaultPrevented: false, target: null, preventDefault: vi.fn() };
  onShortcutKey(e as unknown as KeyboardEvent);
  return e;
}

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  forgetKeys();
  forgetPane();
  resetCodeView();
  fixture.store = createStore({ request: vi.fn(async () => ({})) } as unknown as BridgeLike, { onAction: () => {} });
  fixture.store.actions.firstRunEnd();
  getSessions().restore([{ id: "lane-1", agent: "claude", cwd: "/w/shop", startedAt: 1, title: "Add the QR", view: "chat", running: false, messages: [] }] as never);
  fixture.store.actions.openSession("lane-1");
  expect(getSessions().chatKey("lane-1")).toBe(LANE);
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetKeys();
  forgetPane();
  resetCodeView();
});

describe("in the developer's view", () => {
  beforeEach(() => setCodeView("developer"));

  it("the pane's key folds the pane and the chips' keys pick a chip, each taking the key", () => {
    expect(paneState().hidden).toBe(false);
    expect(press("pane").preventDefault).toHaveBeenCalledOnce();
    expect(paneState().hidden).toBe(true);
    for (const [action, view] of [["pane-diff", "diff"], ["pane-preview", "preview"], ["pane-tests", "tests"]] as const) {
      expect(press(action).preventDefault, action).toHaveBeenCalledOnce();
      expect(paneView(LANE), action).toBe(view);
    }
    // choosing a chip shows the pane, as it does from its button
    expect(paneState().hidden).toBe(false);
  });
});

describe("in the owner's view", () => {
  beforeEach(() => setCodeView("owner"));

  it("leaves all four keys to the page, which has no pane to fold or to pick a chip on, and sets nothing", () => {
    for (const action of PANE_KEYS) expect(press(action).preventDefault, action).not.toHaveBeenCalled();
    expect(paneState()).toEqual({ width: null, hidden: false, views: {} });
    expect(paneView(LANE)).toBe("diff");
  });

  it("holds nothing back for the developer's view: a press made unseen is not there when the view is switched", () => {
    press("pane");
    press("pane-tests");
    setCodeView("developer");
    expect(paneState().hidden).toBe(false);
    expect(paneView(LANE)).toBe("diff");
    // the keys work again at once
    press("pane-tests");
    expect(paneView(LANE)).toBe("tests");
  });
});
