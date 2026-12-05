// The tag (the design system's Tag): the state of a job, a lane, a run or a member, in a word and a dot. The word
// always says the state, so colour is never the only sign. Working is the one tag whose dot moves (the Pulse, the loop
// for work in progress); Needs you waits for the person and stays still, as approvals, money and errors do.
import type { ReactNode } from "react";

/** work: working. wait: needs you. ok: done or checked. bad: failed. idle: paused or idle. */
export type TagTone = "work" | "wait" | "ok" | "bad" | "idle";

export interface TagProps {
  tone?: TagTone | undefined;
  /** The state in a word: "Working", "Needs you", "Done". */
  children: ReactNode;
  testId?: string | undefined;
  /** What the state means, shown on hover (a lane's tag says what its row says under it). */
  title?: string | undefined;
  /** The host's own `data-*` marks, such as the state a row is in, which a test or a style of the host reads. `data-tone` is
   *  the tag's own and cannot be set here. */
  extra?: { [K in `data-${string}`]?: string | undefined } | undefined;
}

export function Tag({ tone = "idle", children, testId, title, extra }: TagProps) {
  return (
    <span className="k-tag" {...extra} data-tone={tone} data-testid={testId} title={title}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}
