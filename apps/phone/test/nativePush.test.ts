// The page's side of the push plugin (src/nativePush.ts, items 241 and 242), against a stand-in for the Swift plugin's
// answers: what reaches the client, and what the plugin is asked.
import { describe, expect, it } from "vitest";
import { nativePush, type PluginCall, type PluginListen } from "../src/nativePush";

const TOKEN = "ab".repeat(32);
const START = "cd".repeat(40);
const ACTIVITY = "ef".repeat(40);

/** The plugin as the Swift side answers, with every call kept. */
function fakePlugin(answers: Record<string, unknown>) {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const handlers: (() => void)[] = [];
  let unregistered = 0;
  const call: PluginCall = async (command, args) => {
    calls.push(args ? { command, args } : { command });
    const answer = answers[command];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const listen: PluginListen = async (plugin, event, handler) => {
    expect([plugin, event]).toEqual(["manut-push", "tokens"]);
    handlers.push(handler);
    return {
      unregister: async () => {
        unregistered += 1;
      },
    };
  };
  return { calls, handlers, call, listen, unregistered: () => unregistered };
}

describe("the app's notifications (item 241)", () => {
  it("gives the device token with its environment and the activity's tokens", async () => {
    const plugin = fakePlugin({
      "plugin:manut-push|current": { target: { token: TOKEN, env: "sandbox", start: START, activity: ACTIVITY }, pushToStart: true },
    });
    const push = nativePush(plugin.call, plugin.listen);
    expect(await push.current()).toEqual({ token: TOKEN, env: "sandbox", start: START, activity: ACTIVITY });
  });

  it("reads no target, or one the relay would refuse, as notifications off", async () => {
    for (const target of [undefined, null, { token: "nothex", env: "sandbox" }, { token: TOKEN, env: "staging" }, { token: TOKEN, env: "sandbox", start: "zz" }]) {
      const plugin = fakePlugin({ "plugin:manut-push|current": { target, pushToStart: true } });
      expect(await nativePush(plugin.call, plugin.listen).current()).toBeNull();
    }
  });

  it("passes on only the fields the Mac takes", async () => {
    const plugin = fakePlugin({ "plugin:manut-push|current": { target: { token: TOKEN, env: "production", title: "October launch plan" } } });
    expect(await nativePush(plugin.call, plugin.listen).current()).toEqual({ token: TOKEN, env: "production" });
  });

  it("registers from the tap, and says why it could not", async () => {
    const ok = fakePlugin({ "plugin:manut-push|register": { ok: true, target: { token: TOKEN, env: "production" }, pushToStart: false } });
    expect(await nativePush(ok.call, ok.listen).register()).toEqual({ ok: true, target: { token: TOKEN, env: "production" } });
    const denied = fakePlugin({ "plugin:manut-push|register": { ok: false, why: "denied", pushToStart: true } });
    expect(await nativePush(denied.call, denied.listen).register()).toEqual({ ok: false, why: "denied" });
    for (const answer of [{ ok: false, why: "something" }, { ok: true }, { ok: true, target: { token: "x", env: "sandbox" } }, new Error("no plugin")]) {
      const plugin = fakePlugin({ "plugin:manut-push|register": answer });
      expect(await nativePush(plugin.call, plugin.listen).register()).toEqual({ ok: false, why: "failed" });
    }
  });

  it("unregisters", async () => {
    const plugin = fakePlugin({});
    await nativePush(plugin.call, plugin.listen).unregister();
    expect(plugin.calls).toEqual([{ command: "plugin:manut-push|unregister" }]);
  });
});

describe("the app's Live Activity (item 242)", () => {
  it("knows from the plugin's answers whether iOS lets the relay start it", async () => {
    const plugin = fakePlugin({ "plugin:manut-push|current": { pushToStart: false } });
    const push = nativePush(plugin.call, plugin.listen);
    // Before any answer: taken as yes, so the client never starts one of the app's own beside the relay's.
    expect(push.activity?.pushToStart).toBe(true);
    await push.current();
    expect(push.activity?.pushToStart).toBe(false);
  });

  it("hands the plugin two counts and nothing else", async () => {
    const plugin = fakePlugin({});
    await nativePush(plugin.call, plugin.listen).activity?.show({ needsYou: 2, working: 1, title: "October launch plan" } as never);
    expect(plugin.calls).toEqual([{ command: "plugin:manut-push|show", args: { needsYou: 2, working: 1 } }]);
  });

  it("tells the client when the tokens change, until it stops listening", async () => {
    const plugin = fakePlugin({});
    let heard = 0;
    const stop = nativePush(plugin.call, plugin.listen).activity?.watch(() => (heard += 1));
    await Promise.resolve();
    plugin.handlers[0]?.();
    expect(heard).toBe(1);
    stop?.();
    plugin.handlers[0]?.();
    expect(heard).toBe(1);
    expect(plugin.unregistered()).toBe(1);
  });

  it("stops a listener that was still being registered", async () => {
    const plugin = fakePlugin({});
    const stop = nativePush(plugin.call, plugin.listen).activity?.watch(() => undefined);
    stop?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(plugin.unregistered()).toBe(1);
  });
});
