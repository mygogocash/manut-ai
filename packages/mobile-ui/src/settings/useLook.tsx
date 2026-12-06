// The phone's look, from the prefs store to the screen (item 340, Gate G1): Settings changes the store, and this puts what the
// store holds where the kit's stylesheets read it, which is `data-t` and `data-oled` on the host's `.r` root and `data-text` on
// `<html>` (packages/ui-kit/app.css, type-scale.css). A default session (System, no pure black, Medium) sets nothing at all.
//
// It does not own those attributes: it sets what the person chose and gives back what was there when the choice ends or the
// view goes. When the host's own writer changes `data-t` while Light or Dark is chosen (a web app following the OS setting), the
// choice is put back at once, and the host's newest value is what is given back when the choice ends.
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
    if (root && theme !== "system") {
      let hostValue = root.getAttribute("data-t");
      set(root, "data-t", theme);
      // The host's writer rewrites the attribute when its own state changes, and this effect would not rerun. Watch for it, keep
      // what it wrote as the value to give back, and put the person's choice back over it.
      // Our own write is dropped from the queue (`takeRecords`) so every record the observer sees is the host's, even when
      // the host writes the very value the person chose: that is still the host's newest value to give back.
      const watch = new MutationObserver(() => {
        hostValue = root.getAttribute("data-t");
        if (hostValue !== theme) root.setAttribute("data-t", theme);
        watch.takeRecords();
      });
      watch.observe(root, { attributes: true, attributeFilter: ["data-t"] });
      // Replaces the plain undo `set` made: the host's newest value, not the one seen when the choice began.
      undo.pop();
      undo.push(() => {
        watch.disconnect();
        if (hostValue === null) root.removeAttribute("data-t");
        else root.setAttribute("data-t", hostValue);
      });
    }
    if (root && oledDark) set(root, "data-oled", "true");
    if (textSize !== "medium") set(document.documentElement, "data-text", textSize);
    return () => undo.reverse().forEach((f) => f());
  }, [theme, oledDark, textSize]);
  return <span ref={marker} hidden />;
}
