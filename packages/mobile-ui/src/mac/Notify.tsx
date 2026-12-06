// "Tell me when my Mac needs me" (item 78d), as the web's Your Mac tab and the phone's Manut page both offer it. Item 335b
// moved it here from apps/web/src/app/mac/MacTab.tsx, which imports it back.
import type { CSSProperties } from "react";
import type { NotifyView } from "@manut/machine-client";
import { OWNER_CARD as CARD } from "@manut/ui-kit";
import type { MacStrings } from "../strings/mac";

const H2: CSSProperties = { margin: 0, fontSize: 17, fontWeight: 600 };

/// "Tell me when my Mac needs me" (item 78d): a switch, what it does in one breath (the words of the notification, that
/// nothing more is in it, and that the relay keeps this phone's push address), and why it did not turn on. Where only the
/// app on the Home Screen can be told (Safari's own tab on an iPhone), one line says so instead.
export function Notify({ m, notify, remote }: { m: MacStrings; notify: NotifyView; remote: { notifyOn(): Promise<void>; notifyOff(): Promise<void> } }) {
  if (notify.offered === "no") return null;
  if (notify.offered === "install") {
    return (
      <p className="hint" style={{ margin: 0 }} data-testid="mac-notify-install">
        {m.notifyInstall}
      </p>
    );
  }
  const tone: Record<NonNullable<NotifyView["note"]>, string> = { denied: "warn", failed: "err", refused: "warn", mac: "warn", later: "info" };
  return (
    <section className="box" style={CARD} aria-labelledby="mac-notify-title">
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <h2 id="mac-notify-title" className="grow" style={{ ...H2, minWidth: 0 }}>
          {m.notifyTitle}
        </h2>
        <button
          type="button"
          className="sw"
          role="switch"
          aria-checked={notify.on}
          aria-labelledby="mac-notify-title"
          aria-describedby="mac-notify-body"
          aria-busy={notify.busy || undefined}
          disabled={notify.busy}
          data-testid="mac-notify"
          // Straight from the tap, so Safari opens its permission prompt.
          onClick={() => void (notify.on ? remote.notifyOff() : remote.notifyOn())}
        />
      </div>
      <p id="mac-notify-body" className="hint" style={{ margin: 0 }}>
        {m.notifyBody}
      </p>
      {notify.note && (
        <div className={`banner ${tone[notify.note]}`} role={notify.note === "later" ? "status" : "alert"}>
          <span className="grow">{m.notifyNotes[notify.note]}</span>
        </div>
      )}
    </section>
  );
}
