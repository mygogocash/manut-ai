import type { CSSProperties, ReactNode } from "react";

// The pieces the owner's pages on a phone share: the card's spacing, the 44px a thumb needs, the notice for something that
// cannot be shown, and the pulse beside a word that is waiting. They came from apps/web/src/ui/owner.tsx (item 335b), so
// the web's pages and the shared mobile views (@manut/mobile-ui) read one copy; that file names them as before. Each draws
// with the host's own classes (`box`, `empty`, `ico`, the `pulse` keyframes of app.css), as it did there.

export const OWNER_CARD: CSSProperties = { padding: 16, display: "flex", flexDirection: "column", gap: 12 };
/// Buttons the owner presses on a phone: at least 44px tall, sharing the row.
export const OWNER_TOUCH: CSSProperties = { minHeight: 44, flex: "1 1 0" };
/// A button that stands alone, such as the retry in a notice: the same 44px, with no share of a row to take.
export const OWNER_TAP: CSSProperties = { minHeight: 44 };

export function Notice({ icon, title, body, children }: { icon: ReactNode; title: string; body: string; children?: ReactNode }) {
  return (
    <section className="box empty">
      <span className="ico">{icon}</span>
      <h2 style={{ margin: "4px 0 0", fontSize: 15, fontWeight: 600 }}>{title}</h2>
      <p>{body}</p>
      {children}
    </section>
  );
}

export function Pulse() {
  return (
    <span
      aria-hidden="true"
      style={{
        width: 6,
        height: 6,
        borderRadius: "var(--rad-pill)",
        background: "currentColor",
        animation: "pulse 1.6s ease-in-out infinite",
      }}
    />
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="box" style={OWNER_CARD} role="status" aria-busy="true">
      <span className="vh">{label}</span>
      <div className="skel" style={{ width: "45%", height: 14 }} />
      <div className="skel" style={{ width: "90%", height: 20 }} />
      <div className="skel" style={{ width: "100%", height: 72 }} />
      <div className="skel" style={{ width: "100%", height: 44 }} />
    </div>
  );
}
