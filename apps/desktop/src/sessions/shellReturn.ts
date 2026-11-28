// Only a physical Return in an ended shell starts anything. Agent Resume and Restart remain explicit buttons.
import { composing } from "../lib/ime";
type ReturnPress = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean; isComposing?: boolean; keyCode?: number; defaultPrevented: boolean; preventDefault(): void; stopPropagation(): void };
export function onShellReturn(e: ReturnPress, state: { shell: boolean; ended: boolean; held: boolean }, start: () => void): boolean {
  if (!state.shell || !state.ended || state.held) return false;
  if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || composing(e) || e.defaultPrevented) return false;
  e.preventDefault();
  e.stopPropagation();
  start();
  return true;
}
