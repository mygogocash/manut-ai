import { describe, expect, it, vi } from "vitest";
import { onShellReturn } from "./shellReturn";

const press = (over = {}) => ({ key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...over });
const ended = { shell: true, ended: true, held: false };

describe("Return in an ended terminal", () => {
  it("starts an ended shell once and consumes only that key", () => {
    const start = vi.fn();
    const e = press();
    expect(onShellReturn(e, ended, start)).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(e.stopPropagation).toHaveBeenCalledOnce();
  });

  it("never starts an agent, including ended, paused and failed agents", () => {
    const start = vi.fn();
    for (const held of [true, false]) for (const dead of [true, false]) {
      expect(onShellReturn(press(), { shell: false, ended: dead, held }, start)).toBe(false);
    }
    expect(start).not.toHaveBeenCalled();
  });

  it("leaves running shells, held rows, repeats, composition, modified keys and paste alone", () => {
    const start = vi.fn();
    for (const over of [{ key: "a" }, { key: "\r" }, { repeat: true }, { isComposing: true }, { keyCode: 229 }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { defaultPrevented: true }]) {
      const e = press(over);
      expect(onShellReturn(e, ended, start)).toBe(false);
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
    expect(onShellReturn(press(), { ...ended, ended: false }, start)).toBe(false);
    expect(onShellReturn(press(), { ...ended, held: true }, start)).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });
});
