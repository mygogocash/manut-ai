// The text under a run's drawing: "Dependencies" (one row per node that waits, and what it waits for) and "Node
// details" (the open node's detail, then a card for each node still running). Moved out of RunGraph.tsx as it was.
import { useMemo, type ReactNode } from "react";
import type { AgentRun, RunNode } from "../lib/runs";
import { t } from "../i18n";
import { durationOf, factsOf, statusOf, titleOf, waitRows, type BoxLayout, type RunStatusIndex } from "./boxView";
import { NodeMark, StatusGlyph } from "./graphParts";
import { DEPS_CAP, type BotModel, type GraphMode } from "./graphSupport";

type NodeById = Map<string, RunNode>;

function DepRows({
  run,
  lay,
  byId,
  statusIndex,
  hover,
  setHover,
  onOpen,
  allDeps,
  setAllDeps,
}: {
  run: AgentRun;
  lay: BoxLayout;
  byId: NodeById;
  statusIndex: RunStatusIndex;
  hover: string | null;
  setHover: (id: string | null) => void;
  onOpen: (id: string | null) => void;
  allDeps: boolean;
  setAllDeps: (f: (v: boolean) => boolean) => void;
}) {
  const deps = useMemo(() => waitRows(lay.shape), [lay]);
  const shownDeps = allDeps || deps.length <= DEPS_CAP + 2 ? deps : deps.slice(0, DEPS_CAP);
  const nameOf = (id: string) => titleOf(byId.get(id)!);
  if (deps.length === 0) return null;
  return (
    <section className="bv-sec" data-testid="run-deps" aria-label={t("graph.deps")}>
      <h4>
        {t("graph.deps")}
        <span className="bx-dim"> · {t("graph.depRows", { n: deps.length })}</span>
      </h4>
      {shownDeps.map((r) => {
        const st = statusOf(byId.get(r.id)!, run, statusIndex);
        const through = r.through.length ? t("graph.through", { n: r.through.length }) : "";
        const full = [...r.on.map((o) => nameOf(o.id)), ...r.through.map(nameOf)].join(", ");
        return (
          <div
            key={r.id}
            className={`bv-dep s-${st.tone}${hover === r.id ? " on" : ""}`}
            data-testid="run-dep"
            data-node={r.id}
            data-on={r.on.map((o) => o.id).join(" ")}
            data-through={r.through.join(" ")}
            title={`${nameOf(r.id)} ${t("graph.waitsFor")}: ${full}`}
            onMouseEnter={() => setHover(r.id)}
            onMouseLeave={() => setHover(null)}
            onClick={() => onOpen(r.id)}
          >
            <span className="bv-dep-t">
              <StatusGlyph icon={st.icon} label={st.word} />
              <span className="bv-dep-n">{nameOf(r.id)}</span>
            </span>
            <span className="bv-dep-on">
              <span className="bv-dep-k">{t("graph.waitsFor")}</span>
              <span className="bv-dep-l">
                {r.on.map((o, i) => {
                  const ps = statusOf(byId.get(o.id)!, run, statusIndex);
                  const last = i === r.on.length - 1 && !through;
                  // a "·" stays with the name before it: a wrapped line starts with a status icon, under the first
                  return (
                    <span key={o.id} className={`bv-dep-p s-${ps.tone}`} data-testid="run-dep-on" data-node={o.id}>
                      <StatusGlyph icon={ps.icon} label={ps.word} />
                      {nameOf(o.id)}
                      {o.kind === "repair" && <span className="bx-dim"> ({t("graph.repair")})</span>}
                      {!last && <span className="bv-dep-k"> ·</span>}
                    </span>
                  );
                })}
                {through && (
                  <span className="bv-dep-p bx-dim" title={r.through.map(nameOf).join(", ")}>
                    {through}
                  </span>
                )}
              </span>
            </span>
          </div>
        );
      })}
      {deps.length > DEPS_CAP + 2 && (
        <button type="button" className="bv-more inline" onClick={() => setAllDeps((v) => !v)} data-testid="run-deps-more">
          {allDeps ? t("graph.fewer") : `${t("graph.more", { n: deps.length - DEPS_CAP })} · ${t("graph.all", { n: deps.length })}`}
        </button>
      )}
    </section>
  );
}

function DetailCards({
  run,
  lay,
  byId,
  statusIndex,
  open,
  nowS,
  bot,
  detail,
  onOpen,
}: {
  run: AgentRun;
  lay: BoxLayout;
  byId: NodeById;
  statusIndex: RunStatusIndex;
  open: string | null;
  nowS: number;
  bot?: BotModel;
  detail?: ReactNode;
  onOpen: (id: string | null) => void;
}) {
  const live = lay.boxes.map((b) => byId.get(b.id)!).filter((n) => n.state === "running" && n.id !== open);
  if (!detail && live.length === 0) return null;
  return (
    <section className="bv-sec" data-testid="run-details" aria-label={t("graph.details")}>
      <h4>{t("graph.details")}</h4>
      {detail}
      {live.map((n) => {
        const st = statusOf(n, run, statusIndex);
        const facts = factsOf(n, run, bot);
        const time = st.timed ? durationOf(n, nowS) : "";
        const where = [t("graph.layer", { n: (lay.shape.layer.get(n.id) ?? 0) + 1 }), n.attempts.length > 1 ? t("graph.attempt", { n: n.attempts.length }) : "", n.lane ?? ""].filter(Boolean);
        return (
          <button key={n.id} type="button" className={`bv-card s-${st.tone}`} data-testid="run-detail" data-node={n.id} onClick={() => onOpen(n.id)}>
            <span className="bv-card-t">
              <StatusGlyph icon={st.icon} />
              <span className="bv-card-n">{titleOf(n)}</span>
            </span>
            {facts.text && (
              <span className="bv-card-l bx-fl">
                <NodeMark mark={facts.mark} />
                <span className="bx-ft">{facts.text}</span>
              </span>
            )}
            <span className="bv-card-l">
              <span>{time ? `${st.word} ${time}` : st.word}</span>
              <span className="bx-dim"> · {where.join(" · ")}</span>
            </span>
          </button>
        );
      })}
    </section>
  );
}

export function GraphSections({
  run,
  lay,
  byId,
  statusIndex,
  mode,
  open,
  onOpen,
  nowS,
  bot,
  detail,
  hover,
  setHover,
  allDeps,
  setAllDeps,
}: {
  run: AgentRun;
  lay: BoxLayout;
  byId: NodeById;
  statusIndex: RunStatusIndex;
  mode: GraphMode;
  open: string | null;
  onOpen: (id: string | null) => void;
  nowS: number;
  bot?: BotModel;
  detail?: ReactNode;
  hover: string | null;
  setHover: (id: string | null) => void;
  allDeps: boolean;
  setAllDeps: (f: (v: boolean) => boolean) => void;
}) {
  // in the full view the text under the drawing starts at the drawing's own left edge (its leftmost box), not the
  // canvas's: the two read as one
  return (
    <div className="bv-secs" style={mode === "full" && lay.boxes.length ? { marginLeft: Math.min(...lay.boxes.map((b) => b.x)) } : undefined} onPointerDown={(e) => e.stopPropagation()}>
      <DepRows run={run} lay={lay} byId={byId} statusIndex={statusIndex} hover={hover} setHover={setHover} onOpen={onOpen} allDeps={allDeps} setAllDeps={setAllDeps} />
      <DetailCards run={run} lay={lay} byId={byId} statusIndex={statusIndex} open={open} nowS={nowS} bot={bot} detail={detail} onOpen={onOpen} />
    </div>
  );
}
