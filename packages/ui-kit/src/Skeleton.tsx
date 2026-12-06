// The skeleton (the design system's Skeleton; the board's Loading pattern): blocks in the shape of what is coming. It
// shows nothing for its first 0.2s, so a fast load shows no skeleton at all; then the blocks, in the Loading move until
// the content replaces them (with no fade). A screen reader hears what is loading once it has taken a second ("Loading
// the team.") and nothing when it is done, since the content speaks; after ten seconds a line says what is slow and that
// the person can leave ("Still loading. You can leave this page."). With reduced motion the blocks are plain and still.
//
// The brief and the board's Timing say 0.2s; the design system's Skeleton page says 300ms. The kit takes 0.2s.
import { useEffect, useState, type ReactNode } from "react";
import { useKitWords } from "./words";

/** Nothing shows before this, so a fast load shows no skeleton. */
export const SKELETON_DELAY_MS = 200;
/** A screen reader hears what is loading once it has taken this long. */
export const SKELETON_SAY_MS = 1000;
/** After this a line says what is slow. */
export const SKELETON_SLOW_MS = 10_000;

export interface SkeletonProps {
  /** The widths of its lines, in the shape of what is coming: ["100%", "72%", 120]. */
  lines?: (string | number)[] | undefined;
  /** Or shapes of its own, drawn with the `k-skel` class. */
  children?: ReactNode;
  /** What is loading, heard once after a second: "Loading the team.". The kit's own word when left out. */
  label?: string | undefined;
  /** What is slow, shown after ten seconds. The kit's own line when left out. */
  slow?: string | undefined;
  testId?: string | undefined;
}

export function Skeleton({ lines = ["100%", "72%", "48%"], children, label, slow, testId }: SkeletonProps) {
  const words = useKitWords();
  // 0: nothing yet, 1: the blocks, 2: and it has said what is loading, 3: and the slow line
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const at = (ms: number, s: number) => setTimeout(() => setStage((now) => Math.max(now, s)), ms);
    const hs = [at(SKELETON_DELAY_MS, 1), at(SKELETON_SAY_MS, 2), at(SKELETON_SLOW_MS, 3)];
    return () => hs.forEach(clearTimeout);
  }, []);
  return (
    <div className="k-skels" data-testid={testId}>
      {stage >= 1 ? (
        <div className="k-skel-shapes" aria-hidden="true">
          {children ?? lines.map((w, i) => <span key={i} className="k-skel" style={{ width: w }} />)}
        </div>
      ) : null}
      <div role="status" aria-atomic="false">
        {stage >= 2 ? <span className="k-vh">{label ?? words.loading}</span> : null}
        {stage >= 3 ? <p className="k-slow">{slow ?? words.stillLoading}</p> : null}
      </div>
    </div>
  );
}
