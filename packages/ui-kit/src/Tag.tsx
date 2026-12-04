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
}

export function Tag({ tone = "idle", children, testId }: TagProps) {
  return (
    <span className="k-tag" data-tone={tone} data-testid={testId}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}
