// The menu's request for this window as the page believes it (item 163l): what it asks the shell, and that nothing but the shell's one
// word is a request. The shell's own rules (which window gets one, that it is taken once and goes stale) are in src-tauri windows/focus.rs.
import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
// main is refused the hint channel (the shell gives it to the second window alone, item 266), so main hears the event, which these tests read
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: (word: unknown) => void = () => {};
  },
  invoke: (command: string, ...rest: unknown[]) => (command === "windows_hear" ? Promise.reject("not_available") : tauri.invoke(command, ...rest)),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: tauri.listen }));

import { MENU_HINT, shellMenu } from "./menuRequest";

// a block body: a mock's reset returns the mock, which a hook would call afterwards as its cleanup
beforeEach(() => {
  tauri.invoke.mockReset();
  tauri.listen.mockReset();
});

describe("the request the menu made for this window", () => {
  it("is read from the shell with no argument, so nothing the page says names whose request it is", async () => {
    tauri.invoke.mockResolvedValue("close");
    expect(await shellMenu.take()).toBe("close");
    expect(tauri.invoke.mock.calls).toEqual([["windows_menu_take"]]);
  });

  it("is a request only for the shell's one word, and none for anything else that answers or for a refusal", async () => {
    for (const answer of [null, undefined, false, true, "Close", "closed", "quit", "", 1, { close: true }, ["close"]]) {
      tauri.invoke.mockResolvedValueOnce(answer);
      expect(await shellMenu.take(), JSON.stringify(answer)).toBeNull();
    }
    // a page the shell refuses (it is not registered, or the call was refused as an owner's) has no request, and is not an error
    tauri.invoke.mockRejectedValueOnce("not_available");
    expect(await shellMenu.take()).toBeNull();
    tauri.invoke.mockRejectedValueOnce(new Error("not allowed"));
    expect(await shellMenu.take()).toBeNull();
  });

  it("hears the one event the shell sends the window that has a request, and carries nothing of the event on", async () => {
    let heard: ((event: { payload: unknown }) => void) | undefined;
    const stop = vi.fn();
    tauri.listen.mockImplementation(async (name: string, handler: (event: { payload: unknown }) => void) => {
      expect(name).toBe("menu-close");
      heard = handler;
      return stop;
    });
    const wake = vi.fn();
    const off = await shellMenu.listen(wake);
    expect(MENU_HINT).toBe("menu-close");
    // whatever a page emitted under that name arrives as a call with no argument: the event's payload is not read
    heard!({ payload: { close: true, label: "main" } });
    expect(wake.mock.calls).toEqual([[]]);
    // and what it returns stops listening through Tauri's own function (which the second window's grant refuses: quietListen.test.ts)
    off();
    expect(stop).toHaveBeenCalledOnce();
  });
});
