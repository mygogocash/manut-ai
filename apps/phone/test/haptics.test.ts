// The page's side of the haptics plugin (src/haptics.ts, item 347), against a stand-in for the Swift plugin: what it is
// asked, and the cases where it must not be.
import { describe, expect, it } from "vitest";
import { haptics, type PluginCall } from "../src/haptics";

function fakePlugin(behaviour: "ok" | "reject" | "throw" | "hang" = "ok") {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const call: PluginCall = (command, args) => {
    calls.push(args ? { command, args } : { command });
    if (behaviour === "throw") throw new Error("no bridge");
    if (behaviour === "reject") return Promise.reject(new Error("no plugin"));
    if (behaviour === "hang") return new Promise(() => undefined);
    return Promise.resolve(undefined);
  };
  return { calls, call };
}

describe("the phone's haptics", () => {
  it("asks the plugin for each haptic by name", () => {
    const plugin = fakePlugin();
    const h = haptics(plugin.call, () => false);
    h.impact("heavy");
    h.notification("warning");
    h.selection();
    expect(plugin.calls).toEqual([
      { command: "plugin:manut-haptics|impact", args: { style: "heavy" } },
      { command: "plugin:manut-haptics|notification", args: { kind: "warning" } },
      { command: "plugin:manut-haptics|selection" },
    ]);
  });

  it("does nothing when reduced motion is asked for", () => {
    const plugin = fakePlugin();
    const h = haptics(plugin.call, () => true);
    h.impact("light");
    h.notification("success");
    h.selection();
    expect(plugin.calls).toEqual([]);
  });

  it("reads prefers-reduced-motion from the page at each call", () => {
    const plugin = fakePlugin();
    let reduce = false;
    const original = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" && reduce })) as typeof matchMedia;
    try {
      const h = haptics(plugin.call);
      h.selection();
      reduce = true;
      h.selection();
      expect(plugin.calls).toHaveLength(1);
    } finally {
      globalThis.matchMedia = original;
    }
  });

  it("does nothing while the caller says the app is busy", () => {
    const plugin = fakePlugin();
    const h = haptics(plugin.call, () => false);
    h.impact("medium", { busy: true });
    h.notification("error", { busy: true });
    h.selection({ busy: true });
    h.selection({ busy: false });
    expect(plugin.calls).toHaveLength(1);
  });

  it("never throws, whatever the plugin does", () => {
    for (const behaviour of ["reject", "throw"] as const) {
      const h = haptics(fakePlugin(behaviour).call, () => false);
      expect(() => {
        h.impact("light");
        h.notification("success");
        h.selection();
      }).not.toThrow();
    }
  });

  it("never throws when the reduced-motion check itself throws, and plays nothing", () => {
    const plugin = fakePlugin("ok");
    const h = haptics(plugin.call, () => {
      throw new Error("no preference");
    });
    expect(() => {
      h.impact("light");
      h.notification("success");
      h.selection();
    }).not.toThrow();
    expect(plugin.calls).toHaveLength(0);
  });

  it("returns at once and waits on nothing", () => {
    const h = haptics(fakePlugin("hang").call, () => false);
    expect(h.selection()).toBeUndefined();
  });

  it("swallows a rejected call without an unhandled rejection", async () => {
    const seen: unknown[] = [];
    const listener = (reason: unknown) => seen.push(reason);
    process.on("unhandledRejection", listener);
    try {
      haptics(fakePlugin("reject").call, () => false).impact("light");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(seen).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });
});
