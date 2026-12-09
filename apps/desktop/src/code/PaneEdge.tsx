// The lane uses the side menu's pointer capture and keyboard resizing pattern (sidebar/SideEdge.tsx).
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { enterName, keyedProps, useKeyShown } from "../app/keyHints";
import { isMacHere } from "../app/keys";
import { t } from "../i18n";
import { Icon } from "../ui/icons";
import { clampPaneWidth, PANE_MAX, PANE_MIN, setPaneWidth, togglePane, usePane } from "./paneState";
import { setPaneWidthIn, type SizeScope } from "./workspaceSizes";

export function PaneToggle() {
  const { hidden } = usePane();
  const key = useKeyShown("pane");
  const label = t(hidden ? "lane.pane.show" : "lane.pane.hide");
  return <button type="button" className="ss-toggle" aria-label={label} aria-expanded={!hidden} {...keyedProps(label, key)} onClick={togglePane} data-testid="lane-pane-toggle"><Icon name="panel-right" /></button>;
}

/** The edge between a lane's chat and its pane. Given a `scope` (item 351) the width it sets is that workspace and project's own;
 *  without one it is the Mac-wide width, as the terminal preview's pane keeps it. */
export function PaneEdge({ width, onDrag, scope }: { width: number | null; onDrag: (width: number | null) => void; scope?: SizeScope }) {
  const setWidth = (w: number | null, at = scope) => (at ? setPaneWidthIn(at, w) : setPaneWidth(w));
  const edge = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(width ?? 380);
  // The pane this edge announces. A switch to another lane replaces the pane (it is keyed by the lane) but keeps this edge, so after
  // each draw the edge looks again and, when the pane is another element, watches that one instead: `aria-valuenow` then follows the
  // pane on screen, the keyboard's steps included (CodeRabbit on #830).
  const watched = useRef<{ pane: HTMLElement; observer: ResizeObserver } | null>(null);
  useEffect(() => {
    const pane = edge.current?.parentElement?.querySelector<HTMLElement>(".lpane") ?? null;
    if (watched.current?.pane === pane) return;
    watched.current?.observer.disconnect();
    watched.current = null;
    if (!pane) return;
    const read = () => setMeasured(Math.round(pane.getBoundingClientRect().width));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(pane);
    watched.current = { pane, observer };
  });
  useEffect(
    () => () => {
      watched.current?.observer.disconnect();
      watched.current = null;
    },
    [],
  );
  // A drag writes to the project it began in, even if another lane is shown by the time it ends (rule 4).
  const start = useRef<{ x: number; width: number; scope?: SizeScope } | null>(null);
  const latest = useRef<number | null>(null);
  const actual = (el: HTMLElement) => el.parentElement?.querySelector<HTMLElement>(".lpane")?.getBoundingClientRect().width ?? width ?? 380;
  const end = () => {
    if (start.current && latest.current !== null) setWidth(latest.current, start.current.scope);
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
      start.current = { x: e.clientX, width: actual(e.currentTarget), scope };
    }}
    onPointerMove={(e) => {
      if (!start.current) return;
      latest.current = clampPaneWidth(start.current.width + start.current.x - e.clientX);
      onDrag(latest.current);
    }}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    onDoubleClick={() => setWidth(null)}
    onKeyDown={(e) => {
      if (e.key === "Enter") { e.preventDefault(); setWidth(null); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        setWidth(actual(e.currentTarget) + (e.key === "ArrowLeft" ? 1 : -1) * (e.shiftKey ? 64 : 16));
      }
    }}
  />;
}
