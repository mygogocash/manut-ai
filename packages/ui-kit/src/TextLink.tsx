// The link (the board's "Link" row): words that go somewhere, in the info blue and underlined, the underline thicker
// under the pointer. With an address it is a link; without one it goes somewhere inside the app, so it is a button that
// looks like a link. One that can't go now is drawn at 45% and stays focusable, so its reason is read.
import type { ReactNode } from "react";

export interface TextLinkProps {
  children: ReactNode;
  /** An address: a real link. */
  href?: string | undefined;
  /** Somewhere inside the app. */
  onClick?: (() => void) | undefined;
  disabled?: boolean | undefined;
  /** Why it can't go now. */
  why?: string | undefined;
  testId?: string | undefined;
}

export function TextLink({ children, href, onClick, disabled, why, testId }: TextLinkProps) {
  if (disabled || why !== undefined) {
    return (
      <button type="button" className="k-link" aria-disabled="true" title={why} data-testid={testId}>
        {children}
      </button>
    );
  }
  if (href !== undefined) {
    return (
      <a className="k-link" href={href} onClick={onClick} data-testid={testId}>
        {children}
      </a>
    );
  }
  return (
    <button type="button" className="k-link" onClick={onClick} data-testid={testId}>
      {children}
    </button>
  );
}
