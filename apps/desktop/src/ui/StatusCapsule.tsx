// The status capsule (item 168; the canvas's Components: status capsule board): a 3 by 5 grid of round dots that light in a pattern of their
// own for each state, and one word with a light passing over it. capsule.css draws it; capsule.ts says which state a turn is in. The file is
// not called Capsule.tsx because a name that differs from capsule.ts only in case is one file on a Mac.
import "./capsule.css";
import { CAPSULE_DOT_COUNT, capsuleWord, type CapsuleState } from "./capsule";

const DOTS = Array.from({ length: CAPSULE_DOT_COUNT }, (_, i) => i);

/** The grid alone: where the capsule has no room for its word (the activity line, whose own words shimmer beside it, and an open lane's
 *  header, beside Working). It is decoration: the words beside it say the state, so a screen reader skips it. Its dots are empty `i`
 *  elements, and the state is `data-s`, which capsule.css lights by. */
export function CapsuleGlyph({ state, testId }: { state: CapsuleState; testId?: string }) {
  return (
    <span className="capsule-g" data-s={state} data-testid={testId} aria-hidden="true">
      {DOTS.map((i) => (
        <i key={i} />
      ))}
    </span>
  );
}

/** The pill: the grid, then the state's word with a light passing over it (the Shimmer, plain grey under reduced motion).
 *
 *  It is the one status region of what it shows, so a screen reader hears the state once when it appears and the new word alone each
 *  time it changes (`aria-atomic` off), never on a frame: the dots and the light move in the stylesheet and change nothing in the page.
 *  `lead` is said before the word on first showing only ("Kami is writing"), so the member's name is not lost with the old typing
 *  bubble's label. */
export function StatusCapsule({ state, lead, testId }: { state: CapsuleState; lead?: string; testId?: string }) {
  return (
    <span className="capsule" role="status" aria-atomic="false" data-state={state} data-testid={testId}>
      {lead ? <span className="vh">{`${lead}. `}</span> : null}
      <CapsuleGlyph state={state} />
      <span className="capsule-w mo-shimmer" data-testid={testId ? `${testId}-word` : undefined}>
        {capsuleWord(state)}
      </span>
    </span>
  );
}
