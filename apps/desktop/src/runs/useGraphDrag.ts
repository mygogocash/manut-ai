// The full view's pointer work: dragging a box (its position only, kept per run), panning the canvas by its
// background, a click that opens or closes a node, and Reset. Moved out of RunGraph.tsx as it was.
import { useRef, useState, type Dispatch, type MutableRefObject, type PointerEvent as RPE, type SetStateAction } from "react";
import type { Rect } from "./boxView";
import { DRAG_PX, DRAWER_W, savePos, type GraphMode, type Pos } from "./graphSupport";

type View = { x: number; y: number; k: number };

export function useGraphDrag({
  runId,
  mode,
  open,
  onOpen,
  rect,
  view,
  setView,
  setOver,
  fitRef,
  openRef,
}: {
  runId: string;
  mode: GraphMode;
  open: string | null;
  onOpen: (id: string | null) => void;
  rect: (id: string) => Rect;
  view: View;
  setView: Dispatch<SetStateAction<View>>;
  setOver: Dispatch<SetStateAction<Pos>>;
  fitRef: MutableRefObject<(reserve?: number, whole?: boolean) => void>;
  openRef: MutableRefObject<string | null>;
}) {
  // the box under the pointer while it is dragged: it lifts
  const [lifted, setLifted] = useState<string | null>(null);
  const drag = useRef<{ id: string | null; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const onDown = (e: RPE, id: string | null) => {
    if (mode !== "full" || e.button !== 0) return;
    const o = id ? rect(id) : view;
    drag.current = { id, sx: e.clientX, sy: e.clientY, ox: o.x, oy: o.y, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: RPE) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return;
    if (!d.moved && d.id) setLifted(d.id);
    d.moved = true;
    if (d.id) {
      const id = d.id;
      setOver((p) => ({ ...p, [id]: { x: Math.round(d.ox + dx / view.k), y: Math.round(d.oy + dy / view.k) } }));
    } else setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
  };
  const onUp = (e: RPE) => {
    const d = drag.current;
    drag.current = null;
    setLifted(null);
    if (!d) return;
    if (d.id && d.moved)
      setOver((p) => {
        savePos(runId, p);
        return p;
      });
    else if (d.id) onOpen(d.id === open ? null : d.id);
    else if (!d.moved && (e.target as HTMLElement).classList.contains("bv-full")) onOpen(null);
  };
  // a drag the system took over ends where the box stands: what is on screen is what is kept
  const onCancel = () => {
    const d = drag.current;
    drag.current = null;
    setLifted(null);
    if (d?.id && d.moved)
      setOver((p) => {
        savePos(runId, p);
        return p;
      });
  };
  const reset = () => {
    savePos(runId, {});
    setOver({});
    requestAnimationFrame(() => fitRef.current(openRef.current ? DRAWER_W : 0));
  };
  return { lifted, onDown, onMove, onUp, onCancel, reset };
}
