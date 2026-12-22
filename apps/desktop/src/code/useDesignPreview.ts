// The preview's one-shot selection is draft context only. Mounting, toggling and picking never call a shell or an agent.
// The picker's wiring is useDesignFrame.ts, shared with the lane's own window (item 163h); this adds where a note goes in the main window:
// a removable chip on the lane's box, with the lane's own scope.
import type { DesignPanel } from "./designFrame";
import { addDesignNote } from "./designMode";
import { useDesignFrame } from "./useDesignFrame";
import type { FrameHere } from "./previewFrame";
import { chatScope } from "../chat/box/scope";
import { getSessions } from "../sessions/sessions";
import { withThrough } from "../chat/box/carry";

export type DesignPreview = DesignPanel;

export function useDesignPreview(chatKey: string, src: string | null, here: FrameHere, generation: string): DesignPreview {
  return useDesignFrame(chatKey, src, here, generation, (pick, note) => {
    const scope = withThrough(chatKey, chatScope(chatKey, null, getSessions().byKey(chatKey), null));
    return addDesignNote(chatKey, pick, note, scope, undefined, generation);
  });
}
