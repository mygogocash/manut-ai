import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ run: vi.fn(), panelMax: false, resize: vi.fn(), rows: [{ id: "first" }, { id: "second" }] }));
vi.mock("./scripts", () => ({ getScripts: () => h.rows, runScript: h.run }));
vi.mock("../state/store", () => ({ getStore: () => ({ getState: () => ({ ui: { firstRun: null, panelMax: h.panelMax } }), actions: { setPanelMax: h.resize } }) }));
import { onTerminalKey } from "../app/shortcuts";
import { closePalette, openPalette } from "../palette/state";
import { closeKeySheet, openKeySheet } from "../keysheet/state";
import { setKeysRecording } from "../app/keys";
const press = (over: Record<string, unknown> = {}) => {
  const e = new Event("keydown", { cancelable: true });
  Object.assign(e, { key: "2", code: "Digit2", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...over });
  return e as KeyboardEvent;
};
beforeEach(() => { h.run.mockReset(); h.resize.mockReset(); h.panelMax = false; closePalette(); closeKeySheet(); });
afterEach(() => { closePalette(); closeKeySheet(); setKeysRecording(false); });
it("captures Control digits before a terminal handles them, with no repeat launches", () => {
  const e = press(); onTerminalKey(e);
  expect(e.defaultPrevented).toBe(true); expect(h.run).toHaveBeenCalledWith("second");
  h.run.mockClear(); onTerminalKey(press({ repeat: true })); expect(h.run).not.toHaveBeenCalled();
  h.panelMax = true; onTerminalKey(press()); expect(h.resize).toHaveBeenCalledWith(false);
});
it("leaves composition, dialogs, palette, key recording and Command digits alone", () => {
  for (const over of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: false, metaKey: true }]) onTerminalKey(press(over));
  const dialog = press(); Object.defineProperty(dialog, "target", { value: { closest: () => true } }); onTerminalKey(dialog);
  openPalette(); onTerminalKey(press()); closePalette();
  openKeySheet(); onTerminalKey(press()); closeKeySheet();
  setKeysRecording(true); onTerminalKey(press());
  expect(h.run).not.toHaveBeenCalled();
});
