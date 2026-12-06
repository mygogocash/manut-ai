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
import { cloneElement, memo, useId, type ButtonHTMLAttributes, type MouseEvent, type ReactElement, type ReactNode } from "react";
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

type Described = { "aria-describedby"?: string | undefined };

/** The button. It is a plain function with no hook of its own, which a test that walks a view's elements and calls each function
 *  component as a function (the desktop's `drawn`, item 328) can call as it calls the rest. The one hook a reason needs, `useId`,
 *  is in `Reasoned`, which every button is drawn inside, with a reason or without one: a reason that comes or goes while the
 *  button has the focus then changes nothing above the `<button>`, so React keeps it and the focus stays (CodeRabbit on #476). The
 *  second child is the reason's place, empty until `Reasoned` fills it, so what a walker sees is the shape this has always had:
 *  the button, then its reason. */
export function Button(props: ButtonProps) {
  const { host, why } = draw(props);
  return (
    <Reasoned why={why}>
      {host}
      {null}
    </Reasoned>
  );
}

/** Draws the button it is given, and beside it the reason that describes the button, when there is one. It is a `memo` component
 *  on purpose: its type is an object and not a function, so a walker that calls every function component passes over it to the
 *  button in its children, as it passes over a Fragment, and `useId` is never called outside a render. The reason is read as the
 *  button's description, from beside it: inside, it would be read as part of its name too. */
const Reasoned = memo(function Reasoned({ why, children }: { why: string | undefined; children: [ReactElement<Described>, null] }) {
  const id = useId();
  const [host] = children;
  if (why === undefined) return <>{host}{null}</>;
  const described = [host.props["aria-describedby"], id].filter(Boolean).join(" ");
  return (
    <>
      {cloneElement(host, { "aria-describedby": described })}
      <span id={id} className="k-vh">
        {why}
      </span>
    </>
  );
});

function draw(props: ButtonProps): { host: ReactElement<Described>; why: string | undefined } {
  if (props.kind === "icon" || props.kind === "send") {
    const { kind, label, children, ...common } = props;
    const s = shared(common);
    const name = s.busy && s.busyLabel ? s.busyLabel : label;
    const cls = `${kind === "send" ? "k-send" : "k-icon"}${s.className ? ` ${s.className}` : ""}`;
    return {
      why: s.why,
      host: (
        <IconButton {...s.attrs} label={name} title={s.why ?? s.title ?? name} className={cls}>
          {s.busy ? <Spinner size={14} tone="current" /> : children}
        </IconButton>
      ),
    };
  }

  const { kind = "secondary", children, ...common } = props;
  const s = shared(common);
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
  return {
    why: s.why,
    host: (
      <button {...s.attrs} title={s.why ?? s.title} className={`k-btn${KIND_CLASS[kind]}${s.className ? ` ${s.className}` : ""}`}>
        {face}
      </button>
    ),
  };
}

/** What every kind does alike: the press it refuses while busy or held for a reason, and how it says so. The caller's own
 *  `aria-describedby` stays in `attrs`; `Reasoned` adds the reason's id to it. */
function shared(c: Common) {
  const { why, disabled, busy, busyLabel, type = "button", testId, onClick, title, className, ...rest } = c;
  // A busy button and one with a reason stay in the tab order and refuse the press themselves; `disabled` alone is the
  // browser's own, which also takes the button out of the tab order.
  const held = Boolean(busy) || why !== undefined;
  return {
    attrs: {
      ...rest,
      type,
      // given as it came (`false` too), so a host that draws or tests the element sees what it passed
      disabled: held ? undefined : disabled,
      "aria-disabled": held || undefined,
      "aria-busy": busy || undefined,
      "data-testid": testId,
      onClick: (e: MouseEvent<HTMLButtonElement>) => {
        if (held) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      },
    },
    busy: Boolean(busy),
    busyLabel,
    why,
    title,
    className,
  };
}
