// The empty state (the design system's EmptyState; the board's Empty pattern): what a page shows before it has
// anything. A face (64px, still) when a member or Manut is the subject, otherwise none, and never a stock picture; a
// title that says the state kindly ("Nothing made yet"), one line on what will show here, and at most one way to start.
// Never a blank area, never "No data". The face is the host's (the faces are item 322's): the kit only gives it room.
import type { ReactNode } from "react";

export interface EmptyStateProps {
  /** A member's or Manut's face, still, 64px. */
  face?: ReactNode;
  title: string;
  /** What will show here. */
  line: string;
  /** The one way to start: a button. */
  action?: ReactNode;
  /** The title's heading level in the page around it. */
  level?: 2 | 3 | 4 | undefined;
  testId?: string | undefined;
}

export function EmptyState({ face, title, line, action, level = 2, testId }: EmptyStateProps) {
  const Heading = level === 4 ? "h4" : level === 3 ? "h3" : "h2";
  return (
    <div className="k-empty" data-testid={testId}>
      {face ? (
        <div className="k-empty-face" aria-hidden="true">
          {face}
        </div>
      ) : null}
      <Heading className="k-empty-title">{title}</Heading>
      <p className="k-empty-line">{line}</p>
      {action}
    </div>
  );
}
