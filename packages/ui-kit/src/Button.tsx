// The button, in the board's six kinds (docs/design/redesign/flows/states.html, "Every control, every state"; the
// design system's Button): primary for the one action a view is for, secondary for the other choices, quiet for "Not
// now" and toolbars, danger only for deleting, icon for a toolbar's square, and send, the round arrow beside the box.
//
// Two states are the kit's to get right rather than the caller's:
// - Busy: the label becomes the ongoing verb ("Sending…") after a 12px ring, and the button keeps its width, so nothing
//   beside it jumps. It holds both faces in one cell from the start (controls.css `.k-faces`), which is why the verb is
//   given up front as `busyLabel`. While busy it stays focusable and says so (aria-busy), but a press does nothing.
// - Unavailable with a reason: given `why` ("Type a name first"), it looks disabled, stays focusable so a keyboard or a
//   screen reader can find out why, says the reason as its description and shows it as a tooltip, and a press does
//   nothing. `disabled` alone is for when the reason is plain (the other buttons of a busy group).
//
// Nothing here sends, posts, pays or deletes: a button only calls its caller, and an action that reaches outside goes
// through an approval there (packages/approval-core). A danger button that deletes opens the ask first.
import { useId, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { IconButton } from "./IconButton";
import { Spinner } from "./Spinner";

export type ButtonKind = "primary" | "secondary" | "quiet" | "danger";

type Native = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "disabled" | "children">;

interface Common extends Native {
  /** Can't be pressed now, and the reason is not plain: shown as a tooltip and read as the button's description. */
  why?: string | undefined;
  /** Can't be pressed, and it is plain why. */
  disabled?: boolean | undefined;
  /** Working: the ring turns and `busyLabel` shows in place of the label. */
  busy?: boolean | undefined;
  /** The ongoing verb it shows while busy ("Sending…"), held in its width from the start. */
  busyLabel?: string | undefined;
  type?: "button" | "submit" | "reset" | undefined;
  testId?: string | undefined;
}

export interface WordButtonProps extends Common {
  kind?: ButtonKind | undefined;
  children: ReactNode;
}

export interface IconKindButtonProps extends Common {
  kind: "icon" | "send";
  /** The button's name, since it has no words: read out, and shown as its tooltip. */
  label: string;
  /** The icon: one of the host's own SVGs, drawn in currentColor. */
  children: ReactNode;
}

export type ButtonProps = WordButtonProps | IconKindButtonProps;

const KIND_CLASS: Record<ButtonKind, string> = { primary: " k-primary", secondary: "", quiet: " k-quiet", danger: " k-danger" };

/** The button. Only one that gives a reason (`why`) needs an id for it to point at, so only that one is a component with a hook:
 *  any other is a plain function, which a test that walks a view's elements and calls each component as a function (the
 *  desktop's `drawn`, item 328) can call as it calls the rest. */
export function Button(props: ButtonProps) {
  return props.why !== undefined ? <ButtonWithReason {...props} /> : draw(props, "");
}

function ButtonWithReason(props: ButtonProps) {
  return draw(props, useId());
}

function draw(props: ButtonProps, reasonId: string) {
  if (props.kind === "icon" || props.kind === "send") {
    const { kind, label, children, ...common } = props;
    const s = shared(common, reasonId);
    const name = s.busy && s.busyLabel ? s.busyLabel : label;
    const cls = `${kind === "send" ? "k-send" : "k-icon"}${s.className ? ` ${s.className}` : ""}`;
    return (
      <>
        <IconButton {...s.attrs} label={name} title={s.why ?? s.title ?? name} className={cls}>
          {s.busy ? <Spinner size={14} tone="current" /> : children}
        </IconButton>
        {s.reason}
      </>
    );
  }

  const { kind = "secondary", children, ...common } = props;
  const s = shared(common, reasonId);
  let face: ReactNode = children;
  if (s.busyLabel !== undefined) {
    // both faces in one cell, one shown: as wide busy as idle, and only the shown one is read
    face = (
      <span className="k-faces">
        <span className="k-face" aria-hidden={s.busy || undefined}>
          {children}
        </span>
        <span className="k-face" aria-hidden={!s.busy || undefined}>
          <Spinner size={12} tone="current" />
          {s.busyLabel}
        </span>
      </span>
    );
  } else if (s.busy) {
    face = (
      <>
        <Spinner size={12} tone="current" />
        {children}
      </>
    );
  }
  return (
    <>
      <button {...s.attrs} title={s.why ?? s.title} className={`k-btn${KIND_CLASS[kind]}${s.className ? ` ${s.className}` : ""}`}>
        {face}
      </button>
      {s.reason}
    </>
  );
}

/** What every kind does alike: the press it refuses while busy or held for a reason, and how it says so. */
function shared(c: Common, reasonId: string) {
  const { why, disabled, busy, busyLabel, type = "button", testId, onClick, title, className, ...rest } = c;
  // A busy button and one with a reason stay in the tab order and refuse the press themselves; `disabled` alone is the
  // browser's own, which also takes the button out of the tab order.
  const held = Boolean(busy) || why !== undefined;
  const described = [rest["aria-describedby"], why !== undefined ? reasonId : undefined].filter(Boolean).join(" ");
  return {
    attrs: {
      ...rest,
      type,
      // given as it came (`false` too), so a host that draws or tests the element sees what it passed
      disabled: held ? undefined : disabled,
      "aria-disabled": held || undefined,
      "aria-busy": busy || undefined,
      "aria-describedby": described || undefined,
      "data-testid": testId,
      onClick: (e: MouseEvent<HTMLButtonElement>) => {
        if (held) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      },
    },
    // The reason is read as the button's description, from beside it: inside, it would be read as part of its name too.
    reason: why !== undefined ? (
      <span id={reasonId} className="k-vh">
        {why}
      </span>
    ) : null,
    busy: Boolean(busy),
    busyLabel,
    why,
    title,
    className,
  };
}
