// A model menu offered to the thread's "Try a faster model", by the key of its chat (item 324).
import { describe, expect, it, vi } from "vitest";
import { askModelMenu, offerModelMenu } from "./askModel";

describe("askModelMenu", () => {
  it("opens the menu of the chat asked for, and no other", () => {
    const kami = vi.fn();
    const kit = vi.fn();
    const off = [offerModelMenu("kami", kami), offerModelMenu("kit", kit)];
    expect(askModelMenu("kami")).toBe(true);
    expect(kami).toHaveBeenCalledTimes(1);
    expect(kit).not.toHaveBeenCalled();
    off.forEach((f) => f());
  });

  it("says there is none once the menu has gone, or for a chat that never had one", () => {
    const open = vi.fn();
    const off = offerModelMenu("kami", open);
    off();
    expect(askModelMenu("kami")).toBe(false);
    expect(askModelMenu("never")).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("opens the newest of two menus for one chat: the one that mounted last is the one on screen", () => {
    const older = vi.fn();
    const newer = vi.fn();
    const off = [offerModelMenu("kami", older), offerModelMenu("kami", newer)];
    askModelMenu("kami");
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();
    off[1]();
    askModelMenu("kami");
    expect(older).toHaveBeenCalledTimes(1);
    off[0]();
  });

  it("changes no model: it only calls what the menu offered", () => {
    const open = vi.fn();
    const off = offerModelMenu("kami", open);
    askModelMenu("kami");
    expect(open).toHaveBeenCalledWith();
    off();
  });
});
