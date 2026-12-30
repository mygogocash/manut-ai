// U10 shared loading state primitive: timed skeleton placeholders matching the incoming layout (page, list, cards, or
// detail), with a 0.2s visual delay so fast loads never flash, a polite screen-reader announcement after 1s, and a calm
// slow-connection note after 10s. Reduced motion turns shimmer blocks into plain soft surfaces via motion.css.
import { useEffect, useState, type ReactNode } from "react";
import { SKELETON_DELAY_MS, SKELETON_SAY_MS, SKELETON_SLOW_MS } from "@manut/ui-kit";
import type { Lang } from "../../i18n";
import { stateText } from "./statesCopy";
import "@manut/ui-kit/controls.css";
import "./statesU10.css";

export type StateLoadLayout = "page" | "list" | "cards" | "detail";

export interface StateLoadProps {
  /** Shape of the placeholder blocks while the page or section loads. */
  readonly layout?: StateLoadLayout | undefined;
  /** Custom placeholder blocks; replaces the preset layout shapes while keeping timing and live-region rules. */
  readonly children?: ReactNode;
  /** Spoken once after `sayMs` in a polite live region. */
  readonly label?: string | undefined;
  /** Shown visually after `slowMs` (or right away when `slowVisible` is true). */
  readonly slow?: string | undefined;
  /** Renders the skeleton shapes immediately on mount (0ms delay), useful for dedicated loading routes. */
  readonly immediate?: boolean | undefined;
  /** Forces the slow-network note to appear immediately alongside the shapes. */
  readonly slowVisible?: boolean | undefined;
  readonly delayMs?: number | undefined;
  readonly sayMs?: number | undefined;
  readonly slowMs?: number | undefined;
  readonly lang?: Lang | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}

function LayoutShapes({ layout }: { readonly layout: StateLoadLayout }) {
  if (layout === "list") {
    return (
      <>
        <span className="u10-skel u10-skel-title" />
        <span className="u10-skel u10-skel-row" />
        <span className="u10-skel u10-skel-row" />
        <span className="u10-skel u10-skel-row" />
        <span className="u10-skel u10-skel-row" />
      </>
    );
  }
  if (layout === "cards") {
    return (
      <div className="u10-skel-grid">
        <span className="u10-skel u10-skel-card" />
        <span className="u10-skel u10-skel-card" />
        <span className="u10-skel u10-skel-card" />
      </div>
    );
  }
  if (layout === "detail") {
    return (
      <>
        <span className="u10-skel u10-skel-title" />
        <span className="u10-skel u10-skel-sub" />
        <span className="u10-skel u10-skel-line" />
        <span className="u10-skel u10-skel-line u10-skel-line-mid" />
        <span className="u10-skel u10-skel-line u10-skel-line-short" />
      </>
    );
  }
  return (
    <>
      <span className="u10-skel u10-skel-title" />
      <span className="u10-skel u10-skel-sub" />
      <span className="u10-skel u10-skel-hero" />
      <div className="u10-skel-grid">
        <span className="u10-skel u10-skel-card" />
        <span className="u10-skel u10-skel-card" />
        <span className="u10-skel u10-skel-card" />
      </div>
      <span className="u10-skel u10-skel-row" />
      <span className="u10-skel u10-skel-row" />
    </>
  );
}

export function StateLoad({
  layout = "page",
  children,
  label,
  slow,
  immediate = false,
  slowVisible = false,
  delayMs = SKELETON_DELAY_MS,
  sayMs = SKELETON_SAY_MS,
  slowMs = SKELETON_SLOW_MS,
  lang,
  className,
  testId = "state-load",
}: StateLoadProps) {
  const initialStage = slowVisible ? 3 : immediate ? 1 : 0;
  // 0: waiting before visual delay, 1: skeleton blocks visible, 2: spoken in polite region, 3: slow line visible
  const [stage, setStage] = useState(initialStage);

  useEffect(() => {
    const start = slowVisible ? 3 : immediate ? 1 : 0;
    setStage(start);
    const timers: ReturnType<typeof setTimeout>[] = [];
    const advanceAt = (ms: number, next: number) => {
      if (start >= next) return;
      timers.push(setTimeout(() => setStage((now) => Math.max(now, next)), Math.max(0, ms)));
    };
    advanceAt(delayMs, 1);
    advanceAt(sayMs, 2);
    advanceAt(slowMs, 3);
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [delayMs, sayMs, slowMs, immediate, slowVisible]);

  const spokenLabel = label ?? stateText("load.label", undefined, lang);
  const slowLine = slow ?? stateText("load.slow", undefined, lang);

  return (
    <div
      className={`u10-state u10-load${className ? ` ${className}` : ""}`}
      aria-busy="true"
      data-layout={layout}
      data-testid={testId}
    >
      {stage >= 1 ? (
        <div className="u10-load-shapes" aria-hidden="true" data-testid={`${testId}-shapes`}>
          {children ?? <LayoutShapes layout={layout} />}
        </div>
      ) : null}
      <div role="status" aria-live="polite" aria-atomic="false" data-testid={`${testId}-status`}>
        {stage >= 2 ? <span className="k-vh">{spokenLabel}</span> : null}
        {stage >= 3 ? (
          <p className="u10-load-slow" data-testid={`${testId}-slow`}>
            {slowLine}
          </p>
        ) : null}
      </div>
    </div>
  );
}
