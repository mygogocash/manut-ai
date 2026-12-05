// The phone's look, from the prefs store to the screen (item 340, Gate G1): Settings changes the store, and this puts what the
// store holds where the kit's stylesheets read it, which is `data-t` and `data-oled` on the host's `.r` root and `data-text` on
// `<html>` (packages/ui-kit/app.css, type-scale.css). A default session (System, no pure black, Medium) sets nothing at all.
//
// It does not own those attributes: it sets what the person chose and gives back what was there when the choice ends or the
// view goes. One known edge: with Light or Dark chosen, the host's own `data-t` follows the phone's setting again if the phone
// changes it, until the next time a pref changes here.
import { useEffect, useRef } from "react";
import { usePrefs } from "../more/usePrefs";
import type { SettingsPrefs } from "./model";

/** The store as Settings reads it: the three look prefs, and one way to change them. */
export function useSettingsPrefs(): SettingsPrefs {
  const { prefs, update } = usePrefs();
  return { theme: prefs.theme, oledDark: prefs.oledDark, textSize: prefs.textSize, set: (change) => update(change) };
}

/** Draws nothing; puts the store's theme, pure black and text size on the page while it is drawn. Mounted by the shell. */
export function AppliedLook() {
  const marker = useRef<HTMLSpanElement>(null);
  const { prefs } = usePrefs();
  const { theme, oledDark, textSize } = prefs;
  useEffect(() => {
    const root = marker.current?.closest<HTMLElement>(".r");
    const undo: (() => void)[] = [];
    const set = (el: HTMLElement, name: string, value: string) => {
      const was = el.getAttribute(name);
      el.setAttribute(name, value);
      undo.push(() => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was)));
    };
    if (root && theme !== "system") set(root, "data-t", theme);
    if (root && oledDark) set(root, "data-oled", "true");
    if (textSize !== "medium") set(document.documentElement, "data-text", textSize);
    return () => undo.reverse().forEach((f) => f());
  }, [theme, oledDark, textSize]);
  return <span ref={marker} hidden />;
}
