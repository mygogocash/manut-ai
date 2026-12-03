// The iPhone app's notifications and Live Activity (items 241 and 242, docs/remote-access.md, "Push to the iPhone app"
// and "The Live Activity"): the shared client's `NativePush`, answered by the push plugin's Swift side
// (src-tauri/push/ios/Sources/PushPlugin.swift). The plugin asks iOS for permission, registers with Apple and follows
// ActivityKit's tokens; the client hands what it gives to the Mac inside the encrypted channel, and the Mac to the relay.
// Nothing here talks to a server, and nothing of a chat goes to the plugin: `show` takes two counts.
import { addPluginListener, invoke } from "@tauri-apps/api/core";
import type { ActivityCounts, LiveActivity, NativePush, RegisterResult } from "@manut/machine-client";
import { apnsTargetOf, apnsTargetOk, type ApnsTarget } from "@manut/remote-channel";

/** Tauri's `invoke` and `addPluginListener`, or a test's stand-ins. */
export type PluginCall = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
export type PluginListen = (plugin: string, event: string, handler: () => void) => Promise<{ unregister(): Promise<void> }>;

const PLUGIN = "manut-push";
const command = (name: string) => `plugin:${PLUGIN}|${name}`;

function fieldOf(answer: unknown, key: string): unknown {
  return answer !== null && typeof answer === "object" ? (answer as Record<string, unknown>)[key] : undefined;
}

/** The target in an answer, as the Mac takes it, or null for none or anything the relay would refuse. */
function targetOf(answer: unknown): ApnsTarget | null {
  const target = fieldOf(answer, "target");
  return apnsTargetOk(target) ? apnsTargetOf(target) : null;
}

export function nativePush(call: PluginCall = invoke, listen: PluginListen = addPluginListener): NativePush {
  // Until the plugin has answered once, the app is taken to be one where the relay starts the activity (iOS 17.2 and
  // later), so the client never asks it to start one the relay would start too. The plugin checks its iOS again anyway.
  let pushToStart = true;
  const heard = (answer: unknown) => {
    const value = fieldOf(answer, "pushToStart");
    if (typeof value === "boolean") pushToStart = value;
    return answer;
  };

  const activity: LiveActivity = {
    get pushToStart() {
      return pushToStart;
    },
    watch(listener) {
      let stopped = false;
      let handle: { unregister(): Promise<void> } | null = null;
      listen(PLUGIN, "tokens", () => {
        if (!stopped) listener();
      }).then(
        (h) => {
          if (stopped) void h.unregister().catch(() => undefined);
          else handle = h;
        },
        () => undefined,
      );
      return () => {
        stopped = true;
        void handle?.unregister().catch(() => undefined);
      };
    },
    async show(counts: ActivityCounts) {
      await call(command("show"), { needsYou: counts.needsYou, working: counts.working });
    },
  };

  return {
    current: async () => targetOf(heard(await call(command("current")))),
    async register(): Promise<RegisterResult> {
      const answer = heard(await call(command("register")).catch(() => null));
      const target = targetOf(answer);
      if (fieldOf(answer, "ok") === true && target) return { ok: true, target };
      return { ok: false, why: fieldOf(answer, "why") === "denied" ? "denied" : "failed" };
    },
    unregister: async () => {
      await call(command("unregister"));
    },
    activity,
  };
}
