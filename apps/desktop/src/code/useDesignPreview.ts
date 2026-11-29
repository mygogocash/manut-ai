// The preview's one-shot selection is draft context only. Mounting, toggling and picking never call a shell or an agent.
import { useEffect, useRef, useState, type RefObject } from "react";
import { DESIGN_POLICY, addDesignNote, designMessage, type DesignPick } from "./designMode";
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
    if (src) frame.current?.contentWindow?.postMessage(JSON.stringify({ type: DESIGN_POLICY.control, enabled: on }), new URL(src).origin);
  };
  useEffect(() => {
    armed.current = false; setEnabled(false); setPick(null); setNote(""); setFull(false);
    if (!src) return;
    const receive = (event: MessageEvent) => {
      if (!armed.current) return;
      const selected = designMessage(event, frame.current?.contentWindow ?? null, src, here);
      if (!selected) return;
      control(false); setPick(selected); setNote(""); setFull(false);
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      armed.current = false;
      frame.current?.contentWindow?.postMessage(JSON.stringify({ type: DESIGN_POLICY.control, enabled: false }), new URL(src).origin);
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
