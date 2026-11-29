// The preview's one-shot selection is draft context only. Mounting, toggling and picking never call a shell or an agent.
import { useEffect, useRef, useState, type RefObject } from "react";
import { addDesignNote, designArrival, sendDesignControl, type DesignPick } from "./designMode";
import type { FrameHere } from "./previewFrame";
import { chatScope } from "../chat/box/scope";
import { getSessions } from "../sessions/sessions";
import { withThrough } from "../chat/box/carry";

export interface DesignPreview {
  frame: RefObject<HTMLIFrameElement | null>;
  enabled: boolean;
  pick: DesignPick | null;
  note: string;
  full: boolean;
  onToggle: () => void;
  onLoad: () => void;
  onNote: (note: string) => void;
  onAdd: () => void;
  onCancel: () => void;
}

export function useDesignPreview(chatKey: string, src: string | null, here: FrameHere, generation: string): DesignPreview {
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
      sendDesignControl(frame.current?.contentWindow, src, false);
    };
  }, [chatKey, src, here.origin, here.windows, generation]);
  return {
    frame, enabled, pick, note, full,
    onToggle: () => { setPick(null); setNote(""); setFull(false); control(!armed.current); },
    // A navigation replaces the guest script and cancels the previous pick, even within the same origin.
    onLoad: () => { control(false); setPick(null); setNote(""); setFull(false); },
    onNote: setNote,
    onCancel: () => { control(false); setPick(null); },
    onAdd: () => {
      if (!pick || !note.trim()) return;
      const scope = withThrough(chatKey, chatScope(chatKey, null, getSessions().byKey(chatKey), null));
      if (addDesignNote(chatKey, pick, note, scope)) { setPick(null); setNote(""); } else setFull(true);
    },
  };
}
