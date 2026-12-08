// A run drawn as a graph: one frontier to a row, equal boxes of text joined by lines (boxView.ts holds the layout,
// the structure of the OMH TUI's box view). A box is the title, the mark of the model that ran the node with
// "Opus 5.5 · high · visual-engineering", and a status icon with a word; it is a thin outline on the page with one
// 2px state line on its left edge: no fill, no gradient, no glow, and no shadow at rest. Every edge is a line with
// rounded turns and a small arrowhead. Under the boxes, "Dependencies" and "Node details" are plain text. The font
// is the app's own. Two sizes: "panel" flows in the side panel at its width (boxes shrink to put a frontier on one
// row; a very long one wraps, shows its first rows and "Show all"); "full" is the same drawing over the chat
// column, where you can drag a box (its position only, kept per run), pan, zoom and Fit. The only motion is the
// boxes appearing one by one, a slow dash riding the edges into a running node, and a box answering the pointer.
// Nothing here changes a run.
//
// This file holds the state and the layout; the drawing is RunGraphDrawing.tsx, the text under it RunGraphSections.tsx,
// the pan and zoom useGraphView.ts, the dragging useGraphDrag.ts, and the shared sizes and the type measurer
// graphSupport.ts.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { AgentRun } from "../lib/runs";
import { t } from "../i18n";
import { createStatusIndex, GEOMETRY, layoutBoxes, movedLines, statusOf, type BoxLayout, type Rect } from "./boxView";
import { reducedMotion } from "./format";
import { GraphDrawing } from "./RunGraphDrawing";
import { GraphSections } from "./RunGraphSections";
import { FULL_STRETCH, loadPos, MARGIN, MAX_ENTRANCE, measureText, PANEL_CAP_ROWS, STAGGER, DRAWER_W, type BotModel, type GraphMode, type Pos } from "./graphSupport";
import { useGraphDrag } from "./useGraphDrag";
import { useGraphView } from "./useGraphView";

export { NodeMark } from "./graphParts";
export type { BotModel, GraphMode } from "./graphSupport";

/** The full view's zoom buttons, Fit and Reset. */
function GraphTools({ view, zoomAt, fit, drawerOpen, moved, reset, size }: { view: { k: number }; zoomAt: (cx: number, cy: number, f: number) => void; fit: (reserve?: number, whole?: boolean) => void; drawerOpen: boolean; moved: boolean; reset: () => void; size: () => { w: number; h: number } }) {
  return (
    <div className="bv-tools" onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" onClick={() => zoomAt(size().w / 2, size().h / 2, 1 / 1.2)} aria-label={t("graph.zoomOut")} title={`${t("graph.zoomOut")} (⌘−)`}>
        −
      </button>
      <span className="bv-zoom" data-testid="run-zoom">
        {Math.round(view.k * 100)}%
      </span>
      <button type="button" onClick={() => zoomAt(size().w / 2, size().h / 2, 1.2)} aria-label={t("graph.zoomIn")} title={`${t("graph.zoomIn")} (⌘+)`}>
        +
      </button>
      <button type="button" onClick={() => fit(drawerOpen ? DRAWER_W : 0, true)} data-testid="run-fit" title="⌘0">
        {t("graph.fit")}
      </button>
      <button type="button" onClick={reset} disabled={!moved} data-testid="run-reset">
        {t("graph.reset")}
      </button>
    </div>
  );
}

export function RunGraph({
  run,
  mode,
  width,
  open,
  onOpen,
  nowS,
  bot,
  detail,
}: {
  run: AgentRun;
  mode: GraphMode;
  /** The width to draw into (the box's inner width). */
  width: number;
  open: string | null;
  onOpen: (id: string | null) => void;
  nowS: number;
  /** The bot's own model: the last fallback for a node's mark. */
  bot?: BotModel;
  /** Panel: the open node's detail, first under "Node details" (the full view shows it in a drawer instead). */
  detail?: ReactNode;
}) {
  // "Show all" on a long frontier (panel) and on the Dependencies list; both reset with the run
  const [opened, setOpened] = useState<Set<number>>(() => new Set());
  const [allDeps, setAllDeps] = useState(false);
  useEffect(() => {
    setOpened(new Set());
    setAllDeps(false);
  }, [run.id]);
  const lay: BoxLayout = useMemo(
    () =>
      layoutBoxes(run, {
        width: Math.max(width, 200) - (mode === "full" ? 2 * MARGIN : 0),
        measure: measureText,
        capRows: mode === "panel" ? PANEL_CAP_ROWS : undefined,
        opened,
        bot,
        stretch: mode === "full" ? FULL_STRETCH : 1,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [run, width, mode, opened, bot?.model, bot?.provider],
  );
  const statusIndex = useMemo(() => createStatusIndex(run.nodes), [run.nodes]);
  const byId = statusIndex.byId;

  // full view: dragged positions override the layout's, per run
  const [over, setOver] = useState<Pos>(() => (mode === "full" ? loadPos(run.id) : {}));
  useEffect(() => setOver(mode === "full" ? loadPos(run.id) : {}), [run.id, mode]);
  const rect = useCallback(
    (id: string): Rect => {
      const b = lay.at.get(id)!;
      const p = over[id] ?? b;
      return { x: p.x, y: p.y, w: b.w, h: b.h };
    },
    [over, lay],
  );
  const moved = Object.keys(over).some((id) => lay.at.has(id));

  // the lines: as the layout ran them; an edge of a box the person moved is one elbow between the two boxes as
  // they stand now
  const edges = useMemo(
    () =>
      movedLines(
        lay,
        rect,
        new Set(Object.keys(over).filter((id) => lay.at.has(id))),
        (id) => statusOf(byId.get(id)!, run, statusIndex).tone,
        (id) => byId.get(id)!.state === "running",
      ),
    [lay, rect, over, byId, run, statusIndex],
  );

  // entrance: the boxes one by one in frontier order, each gap's lines once the boxes under it are in
  const still = useMemo(() => reducedMotion(), []);
  const step = Math.min(STAGGER, MAX_ENTRANCE / Math.max(1, lay.boxes.length));
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    setPlayed(false);
    const h = setTimeout(() => setPlayed(true), MAX_ENTRANCE + 400);
    return () => clearTimeout(h);
  }, [run.id, mode]);
  const animate = !still && !played;

  // ---- full view: pan / zoom / drag
  const { box, openRef, view, setView, fit, fitRef, zoomAt, drawerOpen } = useGraphView({ run, mode, open, lay, rect });
  const { lifted, onDown, onMove, onUp, onCancel, reset } = useGraphDrag({ runId: run.id, mode, open, onOpen, rect, view, setView, setOver, fitRef, openRef });

  // hovering a box lights its own lines and steps the rest back
  const [hover, setHover] = useState<string | null>(null);

  const drawing = <GraphDrawing run={run} lay={lay} byId={byId} statusIndex={statusIndex} edges={edges} rect={rect} mode={mode} open={open} onOpen={onOpen} nowS={nowS} bot={bot} hover={hover} setHover={setHover} lifted={lifted} animate={animate} step={step} onDown={onDown} setOpened={setOpened} />;
  const sections = <GraphSections run={run} lay={lay} byId={byId} statusIndex={statusIndex} mode={mode} open={open} onOpen={onOpen} nowS={nowS} bot={bot} detail={detail} hover={hover} setHover={setHover} allDeps={allDeps} setAllDeps={setAllDeps} />;

  const vars = { "--bv-line": `${GEOMETRY.line}px` } as CSSProperties;
  const data = {
    "data-testid": "run-graph",
    "data-frontiers": lay.shape.rows.length,
    "data-per-row": lay.perRow,
    "data-box": lay.boxW,
    "data-gap": lay.gap,
    "data-nets": lay.nets.length,
    // every edge between two boxes on screen has a line: these two are equal
    "data-edges": lay.shape.edges.filter((e) => lay.at.has(e.from) && lay.at.has(e.to)).length,
    "data-drawn": lay.drawn.size,
    "data-crowded": lay.crowded,
    "data-tight": lay.tight.length,
  };
  if (mode === "panel")
    return (
      <div className={`bv bv-panel${still ? " still" : ""}`} style={vars} {...data}>
        {drawing}
        {sections}
      </div>
    );
  return (
    <div
      ref={box}
      className={`bv bv-full${still ? " still" : ""}`}
      style={vars}
      {...data}
      data-zoom={view.k.toFixed(2)}
      onPointerDown={(e) => onDown(e, null)}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onCancel}
      onScroll={(e) => {
        // focusing a box scrolls an overflow:hidden box; panning is ours, so undo it
        e.currentTarget.scrollLeft = 0;
        e.currentTarget.scrollTop = 0;
      }}
    >
      <div className="bv-canvas" style={{ width: lay.w, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        {drawing}
        {sections}
      </div>
      <GraphTools view={view} zoomAt={zoomAt} fit={fit} drawerOpen={drawerOpen} moved={moved} reset={reset} size={() => ({ w: box.current?.clientWidth ?? 0, h: box.current?.clientHeight ?? 0 })} />
    </div>
  );
}
