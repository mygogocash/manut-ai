// Only a physical Return in an ended shell starts anything. Agent Resume and Restart remain explicit buttons.
import { composing } from "../lib/ime";
import type { TermOwner } from "./termOwner";
type ReturnPress = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean; isComposing?: boolean; keyCode?: number; defaultPrevented: boolean; preventDefault(): void; stopPropagation(): void };
export function onShellReturn(e: ReturnPress, state: { shell: boolean; ended: boolean; held: boolean }, start: () => void): boolean {
  if (!state.shell || !state.ended || state.held) return false;
  if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || composing(e) || e.defaultPrevented) return false;
  e.preventDefault();
  e.stopPropagation();
  start();
  return true;
}

/** The line that tells a person how to start an ended shell again, built from `words` only when it is true. While a display in another window
 *  holds the terminal's keys it is not: that window takes no key once the program has ended, so Return does nothing there, and the line would
 *  promise what the person cannot do (item 163p). The end itself is still said, by the line before it; and a terminal that comes back to the
 *  main window has Return again, which the key list names. Empty when there is nothing to say. */
export function shellReturnLine(owner: Pick<TermOwner, "active">, words: () => string): string {
  return owner.active === "presentation" ? "" : words();
}
