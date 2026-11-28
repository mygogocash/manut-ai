// The lane uses the side menu's pointer capture and keyboard resizing pattern (sidebar/SideEdge.tsx).
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { enterName, keyedProps, useKeyShown } from "../app/keyHints";
import { isMacHere } from "../app/keys";
import { t } from "../i18n";
import { Icon } from "../ui/icons";
import { clampPaneWidth, PANE_MAX, PANE_MIN, setPaneWidth, togglePane, usePane } from "./paneState";

export function PaneToggle() {
  const { hidden } = usePane();
  const key = useKeyShown("pane");
  const label = t(hidden ? "lane.pane.show" : "lane.pane.hide");
  return <button type="button" className="ss-toggle" aria-label={label} aria-expanded={!hidden} {...keyedProps(label, key)} onClick={togglePane} data-testid="lane-pane-toggle"><Icon name="panel-right" /></button>;
}

export function PaneEdge({ width, onDrag }: { width: number | null; onDrag: (width: number | null) => void }) {
  const edge = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(width ?? 380);
  useEffect(() => {
    const pane = edge.current?.parentElement?.querySelector<HTMLElement>(".lpane");
    if (!pane) return;
    const read = () => setMeasured(Math.round(pane.getBoundingClientRect().width));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  const start = useRef<{ x: number; width: number } | null>(null);
  const latest = useRef<number | null>(null);
  const actual = (el: HTMLElement) => el.parentElement?.querySelector<HTMLElement>(".lpane")?.getBoundingClientRect().width ?? width ?? 380;
  const end = () => {
    if (start.current && latest.current !== null) setPaneWidth(latest.current);
    start.current = null;
    latest.current = null;
    onDrag(null);
  };
  return <div
    className="lp-edge" role="separator" aria-orientation="vertical" aria-label={t("lane.pane.resize")} title={t("lane.pane.resizeTip", { key: enterName(isMacHere()) })}
    ref={edge} aria-valuenow={measured} aria-valuemin={PANE_MIN} aria-valuemax={PANE_MAX} tabIndex={0} data-testid="lane-pane-resizer"
    onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      start.current = { x: e.clientX, width: actual(e.currentTarget) };
    }}
    onPointerMove={(e) => {
      if (!start.current) return;
      latest.current = clampPaneWidth(start.current.width + start.current.x - e.clientX);
      onDrag(latest.current);
    }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={() => setPaneWidth(null)}
    onKeyDown={(e) => {
      if (e.key === "Enter") { e.preventDefault(); setPaneWidth(null); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        setPaneWidth(actual(e.currentTarget) + (e.key === "ArrowLeft" ? 1 : -1) * (e.shiftKey ? 64 : 16));
      }
    }}
  />;
}
