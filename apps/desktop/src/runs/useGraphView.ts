// The full view's pan and zoom: the view's own state, Fit (the whole run in view, or the drawing at its own size from
// its first frontier), the refit when the drawing changes size or the box is resized, the slide that keeps an opened
// box out from under the drawer, and the zoom keys and wheel. Moved out of RunGraph.tsx as it was, with its effects in
// the same order.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BoxLayout, Rect } from "./boxView";
import { DRAWER_W, MARGIN, MAX_FIT, MIN_FIT, type GraphMode } from "./graphSupport";

export function useGraphView({ run, mode, open, lay, rect }: { run: { id: string }; mode: GraphMode; open: string | null; lay: BoxLayout; rect: (id: string) => Rect }) {
  const box = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  /** `whole`: the whole run in view (the Fit button). Otherwise the drawing at its own size from its first
   *  frontier, as text starts at the top; only a run wider than the box is scaled down. */
  const fit = useCallback(
    (reserve = 0, whole = false) => {
      const el = box.current;
      if (!el || !lay.boxes.length) return;
      const rs = lay.boxes.map((b) => rect(b.id));
      const minX = Math.min(...rs.map((r) => r.x)) - MARGIN;
      const minY = Math.min(...rs.map((r) => r.y)) - MARGIN;
      const maxX = Math.max(...rs.map((r) => r.x + r.w)) + MARGIN;
      const maxY = Math.max(...rs.map((r) => r.y + r.h)) + MARGIN;
      let W = el.clientWidth - reserve;
      if (reserve) {
        // the drawer only needs room when the run, at the whole width, would reach under it
        const k0 = Math.min(MAX_FIT, el.clientWidth / (maxX - minX));
        if ((el.clientWidth + (maxX - minX) * k0) / 2 <= el.clientWidth - reserve) W = el.clientWidth;
      }
      // the drawing starts at the plan header's left edge (the x of the plan title), as the text above it does
      const title = el.closest('[data-testid="run-graph-box"]')?.querySelector<HTMLElement>('[data-testid="run-plan-title"]');
      const lead = title ? Math.max(0, title.getBoundingClientRect().left - el.getBoundingClientRect().left) : MARGIN;
      const want = Math.min((W - lead) / (maxX - minX - MARGIN), whole ? el.clientHeight / (maxY - minY) : Infinity);
      const k = Math.min(MAX_FIT, Math.max(MIN_FIT, want));
      const sel = openRef.current && lay.at.has(openRef.current) ? rect(openRef.current) : null;
      if (want >= MIN_FIT || !sel) return setView({ k, x: lead - (minX + MARGIN) * k, y: -minY * k });
      // too wide to show whole next to the drawer: keep the open box in view
      setView({ k, x: W / 2 - (sel.x + sel.w / 2) * k, y: Math.min(-minY * k, el.clientHeight / 2 - (sel.y + sel.h / 2) * k) });
    },
    [lay, rect],
  );
  const fitRef = useRef(fit);
  fitRef.current = fit;
  // fit when the run opens and when its drawing changes size (a node was added, the window was resized): a refresh
  // of a live run that moves nothing keeps the view where the person left it
  const shape = `${run.id}|${lay.boxes.length}|${Math.round(lay.w)}|${Math.round(lay.h)}`;
  useLayoutEffect(() => {
    if (mode === "full") fitRef.current(openRef.current ? DRAWER_W : 0);
  }, [shape, mode]);
  // the box grows while the side panel steps aside: refit on resize
  useEffect(() => {
    const el = box.current;
    if (mode !== "full" || !el || typeof ResizeObserver === "undefined") return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - w) < 2) return;
      w = el.clientWidth;
      fitRef.current(openRef.current ? DRAWER_W : 0);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);
  // the drawer sits on the right: a box opened under it slides into view; the person's pan and zoom stay otherwise
  const drawerOpen = mode === "full" && !!open;
  useEffect(() => {
    const el = box.current;
    if (mode !== "full" || !el || !open || !lay.at.has(open)) return;
    const r = rect(open);
    setView((v) => {
      const over = (r.x + r.w) * v.k + v.x - (el.clientWidth - DRAWER_W);
      return over > 0 ? { ...v, x: v.x - over - 16 } : v;
    });
    // only when another node is opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  const zoomAt = (cx: number, cy: number, f: number) =>
    setView((v) => {
      const k = Math.min(2.5, Math.max(0.25, v.k * f));
      const r = k / v.k;
      return { k, x: cx - (cx - v.x) * r, y: cy - (cy - v.y) * r };
    });
  // ⌘+ / ⌘− / ⌘0
  useEffect(() => {
    if (mode !== "full") return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const el = box.current;
      if (!el) return;
      if (e.key === "=" || e.key === "+") zoomAt(el.clientWidth / 2, el.clientHeight / 2, 1.15);
      else if (e.key === "-") zoomAt(el.clientWidth / 2, el.clientHeight / 2, 1 / 1.15);
      else if (e.key === "0") fitRef.current(openRef.current ? DRAWER_W : 0, true);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);
  useEffect(() => {
    const el = box.current;
    if (mode !== "full" || !el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      // pinch arrives as ctrl+wheel; ⌘+wheel zooms too; a plain two-finger scroll pans
      if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.01));
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [mode]);

  return { box, openRef, view, setView, fit, fitRef, zoomAt, drawerOpen };
}
