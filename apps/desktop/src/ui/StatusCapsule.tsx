// The status capsule (item 168; the canvas's Components: status capsule board): a 3 by 5 grid of round dots that light in a pattern of their
// own for each state, and one word with a light passing over it. capsule.css draws it; capsule.ts says which state a turn is in. The file is
// not called Capsule.tsx because a name that differs from capsule.ts only in case is one file on a Mac.
import "./capsule.css";
import { CAPSULE_DOT_COUNT, capsuleWord, type CapsuleState } from "./capsule";
import { usePaced } from "./paced";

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
 *  What a screen reader hears is a hidden status region of its own (the flow's "an aria-live polite region updated at most every 5s"),
 *  and the word on the pill is hidden from it, so the word is read once. The pill changes at once, as the work moves; the region says a
 *  new word at most every five seconds (paced.ts), so a turn that changes step many times a second is not read out step by step. The
 *  region is told what changed and no more (`aria-atomic` off): the first showing says who works (`lead`, "Kami is writing"), and
 *  after it only the word. `note` is a sentence added after the word, said once as it comes ("The model is slow right now"). The dots and
 *  the light move in the stylesheet and change nothing in the page. */
export function StatusCapsule({ state, lead, note, testId }: { state: CapsuleState; lead?: string; note?: string; testId?: string }) {
  const word = capsuleWord(state);
  const said = usePaced(word);
  return (
    <span className="capsule" data-state={state} data-testid={testId}>
      <span className="vh" role="status" aria-atomic="false" data-state={state}>
        {lead ? <span>{`${lead}. `}</span> : null}
        <span>{said}</span>
        {note ? <span>{` ${note}`}</span> : null}
      </span>
      <CapsuleGlyph state={state} />
      <span className="capsule-w mo-shimmer" aria-hidden="true" data-testid={testId ? `${testId}-word` : undefined}>
        {word}
      </span>
    </span>
  );
}
