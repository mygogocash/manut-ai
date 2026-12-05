// The phone's haptics (item 347, docs/ios-design.md), over the haptics plugin's Swift side
// (src-tauri/haptics/ios/Sources/HapticsPlugin.swift).
//
// A haptic follows what happened: an ask the Mac has settled, a send that went, a tab that changed. It never stands in
// for it. A tap that is the only sign an approval was answered would tell a person with Reduce Motion on, or a phone on
// silent in a pocket, nothing, so every screen shows the result in words as well and calls here after it, not instead.
//
// What this file promises: nothing happens when `prefers-reduced-motion: reduce` matches (the plugin checks iOS's own
// setting too) or when the caller says the app is busy (a Mac that is working should not buzz the hand for every line);
// nothing throws; and nothing waits, so a caller never needs to await or catch.
import { invoke } from "@tauri-apps/api/core";

/** Tauri's `invoke`, or a test's stand-in. */
export type PluginCall = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export type ImpactStyle = "light" | "medium" | "heavy";
export type NotificationKind = "success" | "warning" | "error";

export interface Haptics {
  /** A tap of the given weight: a button that did something. */
  impact(style: ImpactStyle, options?: HapticOptions): void;
  /** A buzz that says how something ended. */
  notification(kind: NotificationKind, options?: HapticOptions): void;
  /** The small tick of moving through a choice. */
  selection(options?: HapticOptions): void;
}

export interface HapticOptions {
  /** True while the app is busy: no haptic is played. */
  busy?: boolean;
}

const command = (name: string) => `plugin:manut-haptics|${name}`;

function reducedMotion(): boolean {
  try {
    return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    // A page that cannot say is treated as one that asked for less: quiet is the safe side.
    return true;
  }
}

export function haptics(call: PluginCall = invoke, reduced: () => boolean = reducedMotion): Haptics {
  const send = (name: string, args: Record<string, unknown> | undefined, options?: HapticOptions) => {
    try {
      // Inside the try so a preference check that throws is as quiet as one that says "reduced".
      if (options?.busy || reduced()) return;
      // Not awaited: the page goes on at once, and a plugin that is missing (a browser, the Mac's tests) or refuses is
      // no one's problem.
      call(command(name), args).then(undefined, () => undefined);
    } catch {
      // A stand-in or a bridge that throws before it returns a promise is the same.
    }
  };
  return {
    impact: (style, options) => send("impact", { style }, options),
    notification: (kind, options) => send("notification", { kind }, options),
    selection: (options) => send("selection", undefined, options),
  };
}
