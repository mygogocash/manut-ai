// The one icon-only button (moved here from apps/desktop/src/ui/IconButton.tsx in item 321, which passes it on): a 26px
// ghost square whose name is its label, read by a screen reader and shown as a tooltip, since it has no words of its
// own. The kit's Button draws its `icon` kind with this, at the board's 34px (controls.css `.k-icon`).
import type { ButtonHTMLAttributes, ReactNode } from "react";

export type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode };

export function IconButton({ label, children, className, ...rest }: IconButtonProps) {
  return (
    <button type="button" aria-label={label} title={label} className={`ui-ib${className ? ` ${className}` : ""}`} {...rest}>
      {children}
    </button>
  );
}
