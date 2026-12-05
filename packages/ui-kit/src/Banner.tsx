// The banner (the design system's Banner; the board's Offline and Paused patterns): a state that lasts, at the top of
// the column it affects, one at a time. It says what is happening and what still works, then at most one button that
// fixes it. warn (the default) is something to know, bad is something that can't work until the person acts, info is
// news, ok is a good state that lasts. It has no close button: it goes when its state does (Paused can't be dismissed).
//
// What a screen reader hears is its own short sentence, once ("Offline."), not the whole banner: polite, unless the
// state blocks what the person is doing ("Everyone is paused.", `urgent`). The sentence is put into a live region that is
// already on the page, a moment after the banner arrives, because a region that arrives with its words is not always read.
import { useEffect, useState, type ReactNode } from "react";

export type BannerTone = "warn" | "bad" | "info" | "ok";

export interface BannerProps {
  tone?: BannerTone | undefined;
  /** What is happening and what still works. */
  children: ReactNode;
  /** The one button that fixes it. */
  action?: ReactNode;
  /** One of the host's own icons, beside the words (so the state is never shown by colour alone). */
  icon?: ReactNode;
  /** What a screen reader hears once when it appears: "Offline.". Nothing when left out. */
  say?: string | undefined;
  /** Say it at once, interrupting: only when the state blocks what the person is doing. */
  urgent?: boolean | undefined;
  testId?: string | undefined;
}

export function Banner({ tone = "warn", children, action, icon, say, urgent, testId }: BannerProps) {
  const [spoken, setSpoken] = useState("");
  useEffect(() => {
    setSpoken(say ?? "");
  }, [say]);
  return (
    <div className="k-banner" data-tone={tone} data-testid={testId}>
      {icon ? (
        <span className="k-banner-ic" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="k-banner-text">{children}</span>
      {action ? <span className="k-banner-act">{action}</span> : null}
      <span role={urgent ? "alert" : "status"} className="k-vh">
        {spoken}
      </span>
    </div>
  );
}
