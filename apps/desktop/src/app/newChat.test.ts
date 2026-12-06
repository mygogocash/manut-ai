// A new chat is Home with the cursor in its box (item 301): the request waits for a box that is not on screen yet, and reaches the one that is.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onNewChat, requestNewChat, resetNewChat } from "./newChat";

afterEach(() => resetNewChat());

describe("asking for a new chat", () => {
  it("reaches the box that is on screen, every time it is asked", () => {
    const focus = vi.fn();
    onNewChat(focus);
    requestNewChat();
    requestNewChat();
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("is kept for the box that mounts with the page, and answered once", () => {
    requestNewChat();
    const first = vi.fn();
    onNewChat(first);
    expect(first).toHaveBeenCalledOnce();
    // a second box, or the same one mounting again, is not answered for a press that was already taken
    const second = vi.fn();
    onNewChat(second);
    expect(second).not.toHaveBeenCalled();
  });

  it("stops reaching a box once it has left the page, and keeps the press for the next", () => {
    const focus = vi.fn();
    const off = onNewChat(focus);
    off();
    requestNewChat();
    expect(focus).not.toHaveBeenCalled();
    const next = vi.fn();
    onNewChat(next);
    expect(next).toHaveBeenCalledOnce();
  });
});
