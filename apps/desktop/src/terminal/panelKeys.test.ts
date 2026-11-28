import { describe, expect, it, vi } from "vitest";
import { defaultKeys, parseChord } from "../app/keys";
import { onPaneKey } from "./Panel";
import { panelPaneKey } from "./panelKeys";
import { getTermPanel, resetTermPanel, toggleTerminal } from "./state";

const key = (code: string, over = {}) => ({ key: code.replace("Key", "").toLowerCase(), code, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...over });
describe("the terminal panel's own split keys", () => {
  it("uses the saved keys, and stops accepting a split's old key when rebound or removed", () => {
    const keys = { ...defaultKeys(true), "terminal-split-right": [parseChord("Meta+KeyB")!], "terminal-split-down": [] };
    expect(panelPaneKey(key("KeyB"), true, keys)).toEqual({ kind: "split", dir: "right" });
    expect(panelPaneKey(key("KeyD"), true, keys)).toBeNull();
    expect(panelPaneKey(key("KeyD", { shiftKey: true }), true, keys)).toBeNull();
    expect(panelPaneKey(key("KeyW"), true, keys)).toEqual({ kind: "close" });
  });
  it("leaves fields, composition and keys a child consumed alone", () => {
    resetTermPanel();
    toggleTerminal();
    const before = getTermPanel();
    for (const over of [{ target: { closest: () => ({}) } }, { isComposing: true }, { defaultPrevented: true }]) {
      const e = { ...key("KeyD"), preventDefault: vi.fn(), stopPropagation: vi.fn(), ...over };
      onPaneKey(e as unknown as KeyboardEvent);
      expect(e.preventDefault).not.toHaveBeenCalled();
      expect(getTermPanel()).toBe(before);
    }
    resetTermPanel();
  });
  it("does not take a chord the person had assigned before the panel split actions existed", () => {
    const keys = { ...defaultKeys(true), search: [parseChord("Meta+KeyD")!] };
    expect(panelPaneKey(key("KeyD"), true, keys)).toBeNull();
  });
});
