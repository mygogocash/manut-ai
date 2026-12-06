// Whether the window has a connection (lib/online.ts, item 328): what the browser says, and only that. A window with no navigator counts
// as online, and the hook follows the browser's two events while it is subscribed, and stops when it is not.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { isOnline, subscribeOnline, useOnline } from "./online";

afterEach(() => vi.unstubAllGlobals());

describe("subscribeOnline", () => {
  it("follows the browser's online and offline events until it is let go, and then hears nothing", () => {
    const heard = new Map<string, Set<() => void>>();
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: () => void) => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(fn),
      removeEventListener: (type: string, fn: () => void) => void heard.get(type)?.delete(fn),
    });
    const changed = vi.fn();
    const off = subscribeOnline(changed);
    for (const fn of heard.get("offline") ?? []) fn();
    for (const fn of heard.get("online") ?? []) fn();
    expect(changed).toHaveBeenCalledTimes(2);
    off();
    expect([...heard.values()].every((s) => s.size === 0)).toBe(true);
  });

  it("does nothing where there is no window to listen to", () => {
    vi.stubGlobal("window", undefined);
    expect(() => subscribeOnline(vi.fn())()).not.toThrow();
  });
});

describe("isOnline", () => {
  it("is what the browser says", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(isOnline()).toBe(false);
    vi.stubGlobal("navigator", { onLine: true });
    expect(isOnline()).toBe(true);
  });

  it("is online where nothing says otherwise: no navigator, or one that does not say", () => {
    vi.stubGlobal("navigator", undefined);
    expect(isOnline()).toBe(true);
    vi.stubGlobal("navigator", {});
    expect(isOnline()).toBe(true);
  });
});

describe("useOnline", () => {
  const Probe = () => createElement("i", { "data-online": String(useOnline()) });

  it("reads the same navigator when the page is drawn to a string, so a test can draw a window offline", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(renderToString(createElement(Probe))).toBe('<i data-online="false"></i>');
    vi.stubGlobal("navigator", { onLine: true });
    expect(renderToString(createElement(Probe))).toBe('<i data-online="true"></i>');
  });
});
