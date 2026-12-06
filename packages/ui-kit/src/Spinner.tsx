// The one busy spinner (moved here from apps/desktop/src/ui/Spinner.tsx in item 321; the desktop's file passes it on with
// its own word for "Working"). It turns on the Spin move (0.8s), the one loop the board allows for something busy, and
// with reduced motion it stands on its still arc, which still says busy.
//
// With a label it is a status a screen reader reads. Without one it is decoration beside words that already say what is
// happening, as in a busy button ("Sending…"), so it is hidden rather than read twice. `tone="current"` draws it in the
// text colour around it (the busy button's ring); the default is the working blue of the app's own spinners.
export interface SpinnerProps {
  size?: number;
  label?: string;
  tone?: "live" | "current";
}

export function Spinner({ size = 12, label, tone = "live" }: SpinnerProps) {
  const className = tone === "current" ? "ui-spin k-spin-current" : "ui-spin";
  const style = { width: size, height: size };
  if (label === undefined) return <span className={className} aria-hidden="true" style={style} />;
  return <span className={className} role="status" aria-label={label} style={style} />;
}
