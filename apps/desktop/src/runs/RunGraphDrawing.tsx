// A run's drawing: the lines with their arrowheads, the "Show all" buttons and one button for each box. Moved out of
// RunGraph.tsx as it was; the state it reads (hover, the opened frontiers, the drag) stays in RunGraph.
import { useMemo, type PointerEvent as RPE } from "react";
import type { RunNode, AgentRun } from "../lib/runs";
import { t } from "../i18n";
import { boxText, GEOMETRY, movedLines, type BoxLayout, type Rect, type RunStatusIndex } from "./boxView";
import { breakable, NodeMark, NodePrMark, StatusGlyph } from "./graphParts";
import { measureText, type BotModel, type GraphMode } from "./graphSupport";
import { prText } from "./pr";

type Edges = ReturnType<typeof movedLines>;
type Texts = Map<string, ReturnType<typeof boxText>>;

interface Shared {
  lay: BoxLayout;
  hover: string | null;
  animate: boolean;
  delayOf: (id: string) => number;
}

function GraphNode({
  n,
  b,
  r,
  tx,
  lay,
  dim,
  on,
  lifted,
  animate,
  delay,
  mode,
  onDown,
  onClick,
  setHover,
}: {
  n: RunNode;
  b: BoxLayout["boxes"][number];
  r: Rect;
  tx: ReturnType<typeof boxText>;
  lay: BoxLayout;
  dim: boolean;
  on: boolean;
  lifted: boolean;
  animate: boolean;
  delay: number;
  mode: GraphMode;
  onDown: (e: RPE, id: string | null) => void;
  onClick: (e: { detail: number }) => void;
  setHover: (id: string | null) => void;
}) {
  const status = [tx.time ? `${tx.statusWord} ${tx.time}` : tx.statusWord, ...tx.extras].join(" · ");
  return (
    <button
      type="button"
      className={`bx s-${tx.tone}${on ? " on" : ""}${dim ? " dim" : ""}${lifted ? " lift" : ""}${animate ? " enter" : ""}`}
      style={{ left: r.x, top: r.y, width: r.w, height: r.h, ...(animate ? { animationDelay: `${delay}ms` } : {}) }}
      data-testid="run-node"
      data-node={n.id}
      data-frontier={b.frontier}
      data-row={b.row}
      data-state={n.state}
      data-tone={tx.tone}
      data-appear={b.index}
      aria-pressed={on}
      aria-label={[tx.title, tx.factsText, status, n.pr ? `PR ${prText(n.pr)}` : ""].filter(Boolean).join(", ")}
      title={tx.title}
      onPointerDown={(e) => {
        e.stopPropagation();
        onDown(e, n.id);
      }}
      onClick={(e) => {
        if (mode === "panel" || e.detail === 0) onClick(e);
      }}
      onMouseEnter={() => setHover(n.id)}
      onMouseLeave={() => setHover(null)}
    >
      <span className="bx-title" data-testid="node-title" data-lines={tx.titleLines} style={{ WebkitLineClamp: tx.titleLines, height: tx.titleLines * GEOMETRY.line }}>
        {tx.repair && <StatusGlyph icon="repair" label={t("graph.repairNode")} />}
        {breakable(tx.title)}
      </span>
      {tx.facts.length > 0 && (
        <span className="bx-facts" data-testid="node-facts" title={tx.factsText}>
          {tx.facts.map((line, i) => (
            <span key={i} className="bx-l bx-fl" style={i > 0 && lay.hang && tx.mark ? { paddingLeft: GEOMETRY.mark + GEOMETRY.markGap } : undefined}>
              {i === 0 && <NodeMark mark={tx.mark} />}
              {line && <span className="bx-ft">{line}</span>}
              {i === tx.facts.length - 1 && tx.via && (
                <span className="bx-via" data-testid="node-via">
                  {line ? ` · ${tx.via}` : tx.via}
                </span>
              )}
            </span>
          ))}
        </span>
      )}
      <span className="bx-l bx-status" data-testid="node-status" title={tx.word !== tx.statusWord ? tx.statusWord : undefined}>
        <StatusGlyph icon={tx.icon} />
        <span className="bx-w">{tx.word}</span>
        {tx.time && <span className="bx-t"> {tx.time}</span>}
        {tx.extras.map((x) => (
          <span key={x} className="bx-t">
            {" · "}
            {x}
          </span>
        ))}
        {tx.pr && <NodePrMark pr={tx.pr} />}
      </span>
    </button>
  );
}

function GraphEdges({ lay, hover, animate, delayOf, edges }: Shared & { edges: Edges }) {
  const lit = (from: string[], to: string) => !!hover && (to === hover || from.includes(hover));
  const after = (ids: string[]) => Math.max(0, ...ids.map(delayOf)) + 160;
  // the edges of a net lie on each other where they share a stretch: the lit ones are drawn last, on top
  const lines = hover ? [...edges.lines].sort((a, b) => Number(lit([a.from], a.to)) - Number(lit([b.from], b.to))) : edges.lines;
  const { arrow, arrowW } = GEOMETRY;
  return (
    <svg className={`bv-edges${hover ? " focus" : ""}`} width={lay.w} height={lay.h} aria-hidden overflow="visible">
      {lines.map((l) => (
        <path
          key={l.key}
          className={`bv-line${lit([l.from], l.to) ? " lit" : ""}${animate ? " enter" : ""}`}
          style={animate ? ({ animationDelay: `${after([l.from, l.to])}ms` }) : undefined}
          d={l.d}
          data-testid="run-edge"
          data-net={l.net}
          data-from={l.from}
          data-to={l.to}
          data-tone={l.tone}
        />
      ))}
      {/* the one motion on a line: a slow dash that rides each edge into a running node, once the lines have
            appeared */}
      {(animate ? [] : edges.flows).map((f) => (
        <path key={f.key} className={`bv-flow${hover && !lit([f.from], f.to) ? " back" : ""}`} d={f.d} data-testid="run-flow" data-from={f.from} data-to={f.to} />
      ))}
      {edges.heads.map((h) => (
        <path
          key={h.key}
          className={`bv-head${lit(h.from, h.to) ? " lit" : ""}${animate ? " enter" : ""}`}
          style={animate ? ({ animationDelay: `${after([...h.from, h.to])}ms` }) : undefined}
          d={`M${h.x},${h.y} l${-arrowW / 2},${-arrow} h${arrowW} Z`}
          data-testid="run-arrow"
          data-to={h.to}
          data-from={h.from.join(" ")}
          data-tip={`${h.x},${h.y}`}
        />
      ))}
    </svg>
  );
}

export function GraphDrawing({
  run,
  lay,
  byId,
  statusIndex,
  edges,
  rect,
  mode,
  open,
  onOpen,
  nowS,
  bot,
  hover,
  setHover,
  lifted,
  animate,
  step,
  onDown,
  setOpened,
}: {
  run: AgentRun;
  lay: BoxLayout;
  byId: Map<string, RunNode>;
  statusIndex: RunStatusIndex;
  edges: Edges;
  rect: (id: string) => Rect;
  mode: GraphMode;
  open: string | null;
  onOpen: (id: string | null) => void;
  nowS: number;
  bot?: BotModel;
  hover: string | null;
  setHover: (id: string | null) => void;
  lifted: string | null;
  animate: boolean;
  /** The gap, in ms, between one box's entrance and the next. */
  step: number;
  onDown: (e: RPE, id: string | null) => void;
  setOpened: (f: (o: Set<number>) => Set<number>) => void;
}) {
  const delayOf = (id: string) => Math.round((lay.at.get(id)?.index ?? 0) * step);
  // hovering a box lights its own lines and steps the rest back
  const near = useMemo(() => {
    const s = new Set<string>();
    if (hover) for (const e of lay.shape.edges) if (e.from === hover || e.to === hover) s.add(e.from).add(e.to);
    return s;
  }, [hover, lay]);
  const texts: Texts = new Map(lay.boxes.map((b) => [b.id, boxText(byId.get(b.id)!, run, lay, lay.inner, nowS, measureText, bot, statusIndex)]));
  return (
    <div className="bv-boxes" style={{ width: lay.w, height: lay.h }} data-testid="run-canvas">
      <GraphEdges lay={lay} hover={hover} animate={animate} delayOf={delayOf} edges={edges} />
      {lay.more.map((m) => (
        <button
          key={m.frontier}
          type="button"
          className="bv-more"
          style={{ left: m.x, top: m.y }}
          data-testid="run-more"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setOpened((o) => (o.has(m.frontier) ? new Set([...o].filter((f) => f !== m.frontier)) : new Set([...o, m.frontier])))}
        >
          {m.hidden > 0 ? `${t("graph.more", { n: m.hidden })} · ${t("graph.all", { n: m.total })}` : t("graph.fewer")}
        </button>
      ))}
      {lay.boxes.map((b) => {
        const n = byId.get(b.id)!;
        return (
          <GraphNode
            key={n.id}
            n={n}
            b={b}
            r={rect(b.id)}
            tx={texts.get(b.id)!}
            lay={lay}
            dim={!!hover && hover !== n.id && !near.has(n.id)}
            on={n.id === open}
            lifted={lifted === n.id}
            animate={animate}
            delay={delayOf(n.id)}
            mode={mode}
            onDown={onDown}
            onClick={() => onOpen(n.id === open ? null : n.id)}
            setHover={setHover}
          />
        );
      })}
    </div>
  );
}
