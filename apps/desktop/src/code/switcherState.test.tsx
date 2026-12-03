import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore, selectAsks, type Action, type BridgeLike, type Store } from "../state/store";
import { getSessions } from "../sessions/sessions";
import { buildGroups, flat } from "../palette/groups";
import type { PaletteCtx } from "../palette/registry";
import { defaultKeys, forgetKeys, setKeys, setKeysRecording } from "../app/keys";
import { onShortcutKey } from "../app/shortcuts";
import { openLane, laneRowsFrom, laneStoresNow } from "./Lanes";
import { LaneSwitcher } from "./LaneSwitcher";
import { cancelLaneSwitcher, laneSwitcherNow, onLaneSwitcherKey, onLaneSwitcherRelease, openLaneSwitcher } from "./switcherState";
import { closePalette, openPalette } from "../palette/state";
import { closeKeySheet, openKeySheet } from "../keysheet/state";

const fixture = vi.hoisted(() => ({ store: null as unknown as Store }));
vi.mock("../state/store", async (original) => ({ ...await original<typeof import("../state/store")>(), getStore: () => fixture.store }));
const request = vi.fn(async () => ({}));
let actions: Action[];
const press = (extra: Record<string, unknown> = {}) => ({ key: "l", code: "KeyL", metaKey: true, altKey: true, ctrlKey: false, shiftKey: false, repeat: false, defaultPrevented: false, target: null, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra }) as unknown as KeyboardEvent;

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  forgetKeys();
  actions = [];
  fixture.store = createStore({ request } as unknown as BridgeLike, { onAction: (a) => actions.push(a) });
  fixture.store.actions.firstRunEnd();
  getSessions().restore(["asking", "done", "working"].map((id, i) => ({ id, agent: "claude", cwd: "/w/shop", startedAt: i + 1, title: id, view: "chat", running: false, messages: [] })) as never);
  fixture.store.dispatch({ type: "event", ev: { event: "approval.request", bot: "agent:asking", request_id: "a", title: "Run?", command: "pnpm add qrcode", choices: ["once", "deny"] }, now: 1 });
  fixture.store.dispatch({ type: "event", ev: { event: "clarify.request", bot: "agent:asking", request_id: "q", question: "Which colour?", choices: ["Red", "Blue"] }, now: 1 });
  fixture.store.dispatch({ type: "event", ev: { event: "message", bot: "agent:asking", id: "m", text: "Waiting for you" }, now: 1 });
  fixture.store.actions.openPage("code");
  request.mockClear();
  actions.length = 0;
});
afterEach(() => {
  cancelLaneSwitcher();
  closePalette({ restore: false });
  closeKeySheet({ restore: false });
  setKeysRecording(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  forgetKeys();
});

describe("only opening a lane", () => {
  const paletteSwitcher = () => {
    const c = { lanes: { codeMode: true, current: null, rows: laneRowsFrom(laneStoresNow(), () => true), open: openLane }, openLaneSwitcher: () => openLaneSwitcher(), lang: "en", bots: [], buddy: null, people: false, places: {}, workflows: [] } as unknown as PaletteCtx;
    return flat(buildGroups(c, "Switch lanes", [])).find((r) => r.id === "do:lane-switcher")!;
  };

  it.each(["MacIntel", "Win32", "Linux x86_64"])("from the palette on %s needs no held modifier: arrows move, Enter opens and every ask stays unanswered", (platform) => {
    vi.stubGlobal("navigator", { platform });
    forgetKeys();
    const before = fixture.store.getState();
    const asks = selectAsks(before);
    const row = paletteSwitcher();
    expect(row).toBeDefined();
    row.run();
    const key = (key: string) => press({ key, code: key, metaKey: false, altKey: false });
    expect(laneSwitcherNow()?.cycle.selected).toBe("asking");
    expect(renderToString(<LaneSwitcher />)).toContain("Arrows to move, Enter to open. Esc cancels.");
    // Picking the palette command with Enter, or releasing its opening modifier, must not open the lane.
    onLaneSwitcherRelease(key("Enter"));
    onLaneSwitcherRelease(key("Control"));
    expect(laneSwitcherNow()?.cycle.selected).toBe("asking");
    onLaneSwitcherKey(key("ArrowDown"));
    expect(laneSwitcherNow()?.cycle.selected).not.toBe("asking");
    onLaneSwitcherKey(key("ArrowUp"));
    expect(laneSwitcherNow()?.cycle.selected).toBe("asking");
    expect(fixture.store.getState()).toBe(before);
    onLaneSwitcherKey(key("Enter"));
    expect(laneSwitcherNow()).toBeNull();
    expect(fixture.store.getState()).toEqual({ ...before, ui: { ...before.ui, view: "session", session: "asking" } });
    expect(fixture.store.getState().chats).toBe(before.chats);
    expect(selectAsks(fixture.store.getState())).toEqual(asks);
    expect(actions).toEqual([{ type: "ui.session", id: "asking" }]);
    expect(request).not.toHaveBeenCalled();
  });

  it("cancels a palette-opened switcher with Esc and ignores later key releases", () => {
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    forgetKeys();
    const row = paletteSwitcher();
    expect(row).toBeDefined();
    row.run();
    onLaneSwitcherKey(press({ key: "Escape", code: "Escape", metaKey: false, altKey: false }));
    onLaneSwitcherRelease(press({ key: "Enter", code: "Enter", metaKey: false, altKey: false }));
    expect(laneSwitcherNow()).toBeNull();
    expect(actions).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["switcher", "palette"])("from the %s changes only selection, never answers either card, sends, starts or reaches the bridge", (source) => {
    const before = fixture.store.getState();
    const asks = selectAsks(before);
    expect(asks).toHaveLength(2);
    if (source === "switcher") {
      onShortcutKey(press());
      expect(laneSwitcherNow()?.cycle.selected).toBe("asking");
      expect(fixture.store.getState()).toBe(before);
      expect(renderToString(<LaneSwitcher />)).toContain('data-testid="lane-switcher-needs"');
      onLaneSwitcherRelease(press({ key: "Meta", code: "MetaLeft", metaKey: false }));
      expect(laneSwitcherNow()).toBeNull();
    } else {
      const c = { lanes: { codeMode: true, current: null, rows: laneRowsFrom(laneStoresNow(), () => true), open: openLane }, lang: "en", bots: [], buddy: null, people: false, places: {}, workflows: [] } as unknown as PaletteCtx;
      flat(buildGroups(c, "asking", [])).find((r) => r.id === "lane:asking")!.run();
    }
    const after = fixture.store.getState();
    expect(after).toEqual({ ...before, ui: { ...before.ui, view: "session", session: "asking" } });
    expect(after.chats).toBe(before.chats);
    expect(selectAsks(after)).toEqual(asks);
    expect(actions).toEqual([{ type: "ui.session", id: "asking" }]);
    expect(request).not.toHaveBeenCalled();
  });

  it("steps only on fresh presses, reverses with Shift, cancels with Esc and ignores a later release", () => {
    onShortcutKey(press());
    const first = laneSwitcherNow()?.cycle.selected;
    onLaneSwitcherKey(press());
    expect(laneSwitcherNow()?.cycle.selected).not.toBe(first);
    onLaneSwitcherKey(press({ shiftKey: true }));
    expect(laneSwitcherNow()?.cycle.selected).toBe(first);
    onLaneSwitcherKey(press({ repeat: true }));
    expect(laneSwitcherNow()?.cycle.selected).toBe(first);
    onLaneSwitcherRelease(press({ key: "l" }));
    expect(laneSwitcherNow()).not.toBeNull();
    onLaneSwitcherKey(press({ key: "Escape" }));
    onLaneSwitcherRelease(press({ metaKey: false, altKey: false }));
    expect(laneSwitcherNow()).toBeNull();
    expect(actions).toEqual([]);
  });

  it("does nothing with no lanes and cancels a destination removed during the hold", () => {
    onShortcutKey(press());
    const sessions = getSessions();
    vi.spyOn(sessions, "getState").mockReturnValue({ ...sessions.getState(), list: [] });
    onLaneSwitcherRelease(press({ metaKey: false }));
    expect(actions).toEqual([]);
    const e = press();
    onShortcutKey(e);
    expect(laneSwitcherNow()).toBeNull();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it.each(["Enter", "ArrowUp", "KeyU"])("cycles a configured %s chord before handling convenience keys, preserving required Shift", (code) => {
    const shift = code === "KeyU";
    expect(setKeys("lane-switcher", [{ meta: false, ctrl: true, alt: false, shift, code }])).toEqual({ ok: true });
    const e = (extra: Record<string, unknown> = {}) => press({ key: code === "KeyU" ? "u" : code, code, metaKey: false, ctrlKey: true, altKey: false, shiftKey: shift, ...extra });
    if (shift) {
      onShortcutKey(e({ shiftKey: false }));
      expect(laneSwitcherNow()).toBeNull();
    }
    onShortcutKey(e());
    expect(laneSwitcherNow()?.cycle.selected).toBe("asking");
    onLaneSwitcherKey(e());
    expect(laneSwitcherNow()?.cycle.selected).not.toBe("asking");
    expect(actions).toEqual([]);
    const selected = laneSwitcherNow()!.cycle.selected;
    onLaneSwitcherRelease(e({ ctrlKey: false }));
    expect(fixture.store.getState().ui.session).toBe(selected);
  });

  it("restores focus on cancellation, and a window blur cancels without opening", () => {
    const focus = vi.fn();
    vi.stubGlobal("document", { activeElement: { focus, isConnected: true } });
    onShortcutKey(press());
    cancelLaneSwitcher();
    expect(focus).toHaveBeenCalledOnce();
    onLaneSwitcherRelease(press({ altKey: false }));
    expect(actions).toEqual([]);
  });

  it.each(["input", "textarea", "select", '[contenteditable]:not([contenteditable="false"])', '[role="textbox"]', ".term-wrap", ".xterm", ".tfind", "[data-own-find]", "[data-code-editor]", ".cm-editor", ".monaco-editor", '[role="dialog"]', '[role="menu"]', '[role="listbox"]'])("leaves %s its key", (selector) => {
    const e = press({ target: { closest: (s: string) => s.split(/,\s*/).includes(selector) ? {} : null } });
    onShortcutKey(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(laneSwitcherNow()).toBeNull();
    expect(actions).toEqual([]);
  });

  it("respects claimed keys, composition, recording and other modals", () => {
    for (const extra of [{ defaultPrevented: true }, { isComposing: true }, { repeat: true }]) onShortcutKey(press(extra));
    setKeysRecording(true);
    onShortcutKey(press());
    setKeysRecording(false);
    openPalette(null);
    onShortcutKey(press());
    closePalette({ restore: false });
    openKeySheet(null);
    onShortcutKey(press());
    expect(laneSwitcherNow()).toBeNull();
    expect(actions).toEqual([]);
    expect(defaultKeys(true)["lane-switcher"][0].alt).toBe(true);
  });
});
