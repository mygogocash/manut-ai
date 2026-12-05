// The canvas beside the chat (item 325; docs/design/redesign/design-system/components/Canvas): a member's job or a draft
// opens here, to the right of whatever the main column shows, and closes again. There is no standing right panel: the
// canvas is only drawn while something is open in it, and it takes the side panel's place (the store closes one when the
// other opens).
//
// The divider between the chat and the canvas drags, or moves with ← and → once focused, and neither side gets narrower
// than 320px; a double click (or Enter) goes back to half and half. Esc anywhere in the canvas closes it, unless something
// inside took the key first (a form's Cancel, a menu, an input method's composition), and the focus goes back to where it
// was when the canvas opened, or to the chat's box when that is gone.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { t } from "../i18n";
import { composing } from "../lib/ime";
import { canvasOver, clampCanvas, readCanvasWidth, saveCanvasWidth } from "./width";
import "./canvas.css";

const STEP = 16;

export interface CanvasPaneProps {
  /** what the canvas shows, read as the region's name */
  label: string;
  onClose: () => void;
  /** the Settings window is over the app: the canvas stays drawn behind it and takes no keys */
  inert?: boolean;
  children: ReactNode;
}

/** Where the focus goes back to when the canvas closes: the element that had it when the canvas opened, if it is still in the
 *  page, or the chat's box. */
function giveBack(to: Element | null) {
  const back = to instanceof HTMLElement && to.isConnected && to !== document.body ? to : document.querySelector<HTMLElement>('[data-testid="composer"]');
  back?.focus();
}

export function CanvasPane({ label, onClose, inert, children }: CanvasPaneProps) {
  const pane = useRef<HTMLElement>(null);
  const [width, setWidth] = useState<number | null>(readCanvasWidth);
  const [roomW, setRoomW] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const start = useRef<{ x: number; w: number } | null>(null);
  // taken before the canvas takes the focus, so closing it gives the focus back to the answer, the row or the button that opened it
  const opener = useRef<Element | null>(typeof document !== "undefined" ? document.activeElement : null);

  useEffect(() => {
    pane.current?.focus({ preventScroll: true });
    const from = opener.current;
    return () => giveBack(from);
  }, []);

  // The room the chat and the canvas share is the stage around them: its width says how wide the canvas may be, and whether
  // both fit at all.
  useLayoutEffect(() => {
    const room = pane.current?.parentElement;
    if (!room) return;
    const read = () => setRoomW(room.getBoundingClientRect().width);
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const seen = new ResizeObserver(read);
    seen.observe(room);
    return () => seen.disconnect();
  }, []);

  // A room of no width is one not laid out yet (or hidden), not a narrow one: it shows the canvas beside, as the stylesheet does.
  const measured = roomW !== null && roomW > 0 ? roomW : null;
  const over = measured !== null && canvasOver(measured);
  const shown = width !== null && measured !== null && !over ? clampCanvas(width, measured) : null;
  const paneW = () => pane.current?.getBoundingClientRect().width ?? 0;
  const fit = (w: number) => (measured === null ? Math.round(w) : clampCanvas(w, measured));

  const end = () => {
    start.current = null;
    if (drag && width !== null) saveCanvasWidth(width);
    setDrag(false);
  };

  return (
    <aside
      ref={pane}
      className={`canvas${over ? " over" : ""}${drag ? " dragging" : ""}`}
      style={shown === null ? undefined : { flexBasis: `${shown}px` }}
      aria-label={label}
      tabIndex={-1}
      inert={inert}
      data-testid="canvas"
      data-over={over || undefined}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || composing(e)) return;
        e.preventDefault();
        onClose();
      }}
    >
      {!over && (
        <div
          className={`canvas-divider${drag ? " on" : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label={t("canvas.resize")}
          aria-valuemin={320}
          aria-valuenow={Math.round(shown ?? paneW())}
          title={t("canvas.resizeTip")}
          tabIndex={0}
          data-testid="canvas-divider"
          onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            start.current = { x: e.clientX, w: paneW() };
            setDrag(true);
          }}
          onPointerMove={(e: PointerEvent<HTMLDivElement>) => {
            const s = start.current;
            // the divider is on the canvas's left edge: moving left makes the canvas wider
            if (s) setWidth(fit(s.w + (s.x - e.clientX)));
          }}
          onPointerUp={end}
          onPointerCancel={end}
          onLostPointerCapture={end}
          onDoubleClick={() => setWidth(saveCanvasWidth(null))}
          onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              const step = e.shiftKey ? STEP * 4 : STEP;
              setWidth(saveCanvasWidth(fit(paneW() + (e.key === "ArrowLeft" ? step : -step))));
            } else if (e.key === "Enter") {
              e.preventDefault();
              setWidth(saveCanvasWidth(null));
            }
          }}
        />
      )}
      {children}
    </aside>
  );
}
