// The picker's wiring for the preview's frame, for the pane beside a lane in the main window (useDesignPreview.ts) and in the lane's own
// window (item 163h, windows/PaneView.tsx): the one place the frame's messages are heard, so the exact-window, exact-origin and "only when
// the person asked" rules (designPick.ts) hold the same in both. Mounting, toggling and picking never call a shell or an agent: what is
// picked is given to `add`, which only ever puts words in the lane's own box, and sending stays the person's press.
import { useEffect, useRef, useState } from "react";
import type { DesignPanel } from "./designFrame";
import { designArrival, sendDesignControl, type DesignPick } from "./designPick";
import type { FrameHere } from "./previewFrame";

/** `scope` names what the panel is for (the lane), so that a panel for another lane starts clean. `add` takes a pick and the person's note and
 *  says whether it took them; false means there was no room, and the panel says so and keeps the pick. */
export function useDesignFrame(scope: string, src: string | null, here: FrameHere, generation: string, add: (pick: DesignPick, note: string) => boolean): DesignPanel {
  const frame = useRef<HTMLIFrameElement>(null);
  const armed = useRef(false);
  const [enabled, setEnabled] = useState(false);
  const [pick, setPick] = useState<DesignPick | null>(null);
  const [note, setNote] = useState("");
  const [full, setFull] = useState(false);
  const control = (on: boolean) => {
    armed.current = on;
    setEnabled(on);
    sendDesignControl(frame.current?.contentWindow, src, on);
  };
  useEffect(() => {
    armed.current = false; setEnabled(false); setPick(null); setNote(""); setFull(false);
    if (!src) return;
    const receive = (event: MessageEvent) => {
      const selected = designArrival(armed.current, event, frame.current?.contentWindow ?? null, src, here);
      if (!selected) return;
      control(false); setPick(selected); setNote(""); setFull(false);
    };
    // Keyboard focus stays on the Design button while the person hovers the preview, so the frame never hears Escape: the app
    // does, and stops the picking. (The page's own script also stops on an Escape it hears, for a frame that has focus.)
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && armed.current) control(false);
    };
    window.addEventListener("message", receive);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("message", receive);
      window.removeEventListener("keydown", escape, true);
      armed.current = false;
      // The frame's window at the moment this ends is the one to tell, so the ref is read here and not copied when it starts.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      sendDesignControl(frame.current?.contentWindow, src, false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, src, here.origin, here.windows, generation]);
  return {
    frame, enabled, pick, note, full,
    onToggle: () => { setPick(null); setNote(""); setFull(false); control(!armed.current); },
    // A navigation replaces the guest script and cancels the previous pick, even within the same origin.
    onLoad: () => { control(false); setPick(null); setNote(""); setFull(false); },
    onNote: setNote,
    onCancel: () => { control(false); setPick(null); },
    onAdd: () => {
      if (!pick || !note.trim()) return;
      if (add(pick, note)) { setPick(null); setNote(""); } else setFull(true);
    },
  };
}
