import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { MachinePreview, MacRemote } from "@manut/machine-client";
import { OWNER_TAP as TAP } from "@manut/ui-kit";
import type { MacStrings } from "../strings/mac";

const COLUMN: CSSProperties = { display: "flex", flexDirection: "column", gap: 8 };

/** Only the current raster has an object address, released on replacement, close, hiding and unmount. Without `controls`
 *  (an iPhone simulator's screen, item 110, whose machine takes no tap or typing) it offers no Take control and no typing. */
export function PreviewScreen({ m, preview, close, controls = true, closeLabel, typable }: {
  m: MacStrings; preview: MachinePreview; close: () => void; controls?: boolean; closeLabel?: string;
  /** Why the machine cannot type a text, checked before sending, as the words to show; null when it can (an Android device,
   *  items 110 and 110a). A function, so each reason has its own words. */
  typable?: (text: string) => string | null;
}) {
  const [url, setUrl] = useState<string | null>(null), [held, setHeld] = useState(false), [failed, setFailed] = useState<false | "unavailable" | "idle">(false), [text, setText] = useState("");
  const [textNote, setTextNote] = useState<string | null>(null);
  const holdPointer = useRef<number | null>(null), holdKey = useRef<string | null>(null);
  const screenLease = useRef<{ preview: MachinePreview; turn: number } | null>(null);
  const failedRef = useRef(false);
  useEffect(() => {
    const previous = screenLease.current;
    const lifetime = previous?.preview === preview ? previous : { preview, turn: 0 };
    screenLease.current = lifetime;
    const turn = ++lifetime.turn;
    let gone = false, timer: ReturnType<typeof setTimeout> | null = null, current: string | null = null;
    const erase = () => { if (current) URL.revokeObjectURL(current); current = null; if (!gone) setUrl(null); };
    const release = () => { holdPointer.current = null; holdKey.current = null; if (!preview.closed) void preview.control(false).catch(() => undefined); setHeld(false); };
    const leave = () => { erase(); void preview.close().catch(() => undefined); };
    const hidden = () => { if (document.visibilityState !== "visible") leave(); };
    const keyUp = (e: KeyboardEvent) => { if (e.key === holdKey.current) release(); };
    const pointerUp = (e: PointerEvent) => { if (e.pointerId === holdPointer.current) release(); };
    const off = preview.subscribe(() => { if (!gone) { setHeld(preview.held); if (preview.closed) { erase(); if (!failedRef.current) close(); } } });
    const poll = async () => {
      if (gone || preview.closed) return;
      try {
        const blob = await preview.nextPicture();
        if (gone || preview.closed) return;
        if (blob) { erase(); current = URL.createObjectURL(blob); setUrl(current); }
        timer = setTimeout(() => void poll(), 1000);
      } catch (error) {
        // The machine asked for a passkey: Work's 15 minutes without an act ended it, which is not a broken machine.
        if (!gone) { failedRef.current = true; setFailed(error instanceof Error && error.message === "preview_idle" ? "idle" : "unavailable"); erase(); off(); await preview.close(); }
      }
    };
    window.addEventListener("blur", release);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("pointercancel", pointerUp);
    window.addEventListener("keyup", keyUp);
    document.addEventListener("visibilitychange", hidden);
    // React remounts effects in development. Start after that rehearsal so its discarded call takes no frame.
    queueMicrotask(() => { if (!gone) void poll(); });
    return () => {
      gone = true; off(); if (timer !== null) clearTimeout(timer); erase();
      window.removeEventListener("blur", release); window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("pointercancel", pointerUp); window.removeEventListener("keyup", keyUp);
      document.removeEventListener("visibilitychange", hidden);
      queueMicrotask(() => { if (lifetime.turn === turn) void preview.close().catch(() => undefined); });
    };
  }, [preview, close]);
  const take = () => { void preview.control(true).catch(() => { setFailed("unavailable"); }); };
  const release = () => { holdPointer.current = null; holdKey.current = null; void preview.control(false).catch(() => undefined); setHeld(false); };
  const textId = useId();
  return <div style={COLUMN} data-testid="machine-preview-screen">
    {failed && <p role="alert">{failed === "idle" ? m.preview.idle : m.preview.unavailable}</p>}
    {!url && !failed && <p className="hint" role="status">{m.preview.loading}</p>}
    {url && <img src={url} alt={m.preview.picture} style={{ maxWidth: "100%", maxHeight: "60vh", objectFit: "contain", alignSelf: "flex-start" }}
      onError={() => { failedRef.current = true; setFailed("unavailable"); void preview.close(); }}
      onClick={(e) => { if (!controls) return; const r = e.currentTarget.getBoundingClientRect(); if (r.width && r.height) void preview.click((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }} />}
    <div className="chips">
      {controls && <button type="button" className={held ? "btn dark" : "btn"} style={TAP} disabled={failed !== false || preview.closed} aria-pressed={held}
        onPointerDown={(e) => { if (holdPointer.current !== null) return; holdPointer.current = e.pointerId; e.currentTarget.setPointerCapture?.(e.pointerId); take(); }}
        onPointerUp={(e) => { if (e.pointerId === holdPointer.current) release(); }} onPointerCancel={(e) => { if (e.pointerId === holdPointer.current) release(); }} onLostPointerCapture={(e) => { if (e.pointerId === holdPointer.current) release(); }}
        onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); holdKey.current = e.key; take(); } }}
        onKeyUp={(e) => { if (e.key === holdKey.current) { e.preventDefault(); release(); } }}>
        {m.preview.take}
      </button>}
      <button type="button" className="btn" style={TAP} onClick={() => { void preview.close(); close(); }}>{closeLabel ?? m.preview.close}</button>
    </div>
    {controls && <>
      <p className="hint" role="status">{held ? m.preview.held : m.preview.hold}</p>
      <form style={COLUMN} onSubmit={(e) => {
        e.preventDefault();
        const why = typable?.(text) ?? null;
        if (why !== null) { setTextNote(why); return; }
        if (held) void preview.text(text).then((ok) => { if (ok) setText(""); });
      }}>
        <div className="field"><label htmlFor={textId}>{m.preview.text}</label><input id={textId} className="input" value={text} maxLength={4096} onChange={(e) => { setText(e.target.value); setTextNote(null); }} /></div>
        <div><button type="submit" className="btn" style={TAP} disabled={!held || !text || failed !== false}>{m.preview.send}</button></div>
        {textNote && <p role="alert" style={{ margin: 0 }}>{textNote}</p>}
      </form>
    </>}
  </div>;
}

export function MachinePreviewPanel({ m, remote }: { m: MacStrings; remote: MacRemote }) {
  const [preview, setPreview] = useState<MachinePreview | null>(null), [port, setPort] = useState(""), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false);
  const here = useRef(true), portId = useId();
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const allowed = remote.may("view_open"), view = remote.view;
  const close = useCallback(() => setPreview(null), []);
  useEffect(() => { if (!allowed && preview) void preview.close(); }, [allowed, preview]);
  if (!allowed) return null;
  const locked = busy || view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  return <section aria-label={m.preview.open} style={COLUMN}>
    {preview && !preview.closed ? <PreviewScreen m={m} preview={preview} close={close} /> : <form style={COLUMN} onSubmit={(e) => {
      e.preventDefault(); if (locked) return; setBusy(true); setFailed(false);
      void remote.openPreview(Number(port)).then((p) => {
        if (!here.current) { void p?.close(); return; }
        setPreview(p); setFailed(!p);
      }).catch(() => { if (here.current) setFailed(true); }).finally(() => { if (here.current) setBusy(false); });
    }}>
      <div className="field"><label htmlFor={portId}>{m.preview.port}</label><input id={portId} className="input" type="number" inputMode="numeric" min={1} max={65535} required value={port} disabled={locked} onChange={(e) => setPort(e.target.value)} /></div>
      <div><button type="submit" className="btn" style={TAP} disabled={locked || !port}>{m.preview.open}</button></div>
      {failed && <p role="alert">{m.preview.failed}</p>}
    </form>}
  </section>;
}
