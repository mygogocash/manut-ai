import { useCallback, useEffect, useRef, useState } from "react";
import type { MachinePreview, MacRemote } from "@manut/machine-client";
import { t } from "../i18n";

/** Only the current raster has an object address, released on replacement, close, hiding and unmount. */
export function PreviewScreen({ preview, close, controls = true, closeLabel, typable }: {
  preview: MachinePreview; close: () => void;
  /** False for a screen that takes no taps or typing (an iPhone simulator, which `simctl` cannot tap): pictures only. */
  controls?: boolean;
  closeLabel?: string;
  /** Why a text cannot be typed into this screen, or null; said before anything is sent, so the machine never has to refuse it. */
  typable?: (text: string) => string | null;
}) {
  const [url, setUrl] = useState<string | null>(null), [held, setHeld] = useState(false), [failed, setFailed] = useState<false | "unavailable" | "idle">(false), [text, setText] = useState("");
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
  const refusal = typable && text ? typable(text) : null;
  const take = () => { void preview.control(true).catch(() => { setFailed("unavailable"); }); };
  const release = () => { holdPointer.current = null; holdKey.current = null; void preview.control(false).catch(() => undefined); setHeld(false); };
  return <div className="mcs-form" data-testid="machine-preview-screen">
    {failed && <p className="mcs-note warn" role="alert">{t(failed === "idle" ? "machines.preview.idle" : "machines.preview.unavailable")}</p>}
    {!url && !failed && <p className="help" role="status">{t("machines.preview.loading")}</p>}
    {url && <div className="mcs-pic"><img src={url} alt={t("machines.preview.picture")}
      onError={() => { failedRef.current = true; setFailed("unavailable"); void preview.close(); }}
      onClick={(e) => { if (!controls) return; const r = e.currentTarget.getBoundingClientRect(); if (r.width && r.height) void preview.click((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }} /></div>}
    <div className="mcs-acts">
      {controls && <button type="button" className={held ? "btn dark" : "btn"} disabled={failed !== false || preview.closed} aria-pressed={held} data-testid="machine-preview-take"
        onPointerDown={(e) => { if (holdPointer.current !== null) return; holdPointer.current = e.pointerId; e.currentTarget.setPointerCapture?.(e.pointerId); take(); }}
        onPointerUp={(e) => { if (e.pointerId === holdPointer.current) release(); }} onPointerCancel={(e) => { if (e.pointerId === holdPointer.current) release(); }} onLostPointerCapture={(e) => { if (e.pointerId === holdPointer.current) release(); }}
        onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); holdKey.current = e.key; take(); } }}
        onKeyUp={(e) => { if (e.key === holdKey.current) { e.preventDefault(); release(); } }}>
        {t("machines.preview.take")}
      </button>}
      <button type="button" className="btn ghost" onClick={() => { void preview.close(); close(); }} data-testid="machine-preview-close">{closeLabel ?? t("machines.preview.close")}</button>
    </div>
    {controls && <p className="help" role="status">{t(held ? "machines.preview.held" : "machines.preview.hold")}</p>}
    {controls && <form className="mcs-form" onSubmit={(e) => { e.preventDefault(); if (held && !refusal) void preview.text(text).then((ok) => { if (ok) setText(""); }); }}>
      <label htmlFor="machine-preview-text" className="mcs-q">{t("machines.preview.text")}</label>
      <input id="machine-preview-text" className="input" value={text} maxLength={4096} onChange={(e) => setText(e.target.value)} />
      {text && refusal && <p className="mcs-note warn" role="alert">{refusal}</p>}
      <div className="mcs-acts"><button type="submit" className="btn" disabled={!held || !text || !!refusal || failed !== false} data-testid="machine-preview-send">{t("machines.preview.send")}</button></div>
    </form>}
  </div>;
}

export function MachinePreviewPanel({ remote }: { remote: MacRemote }) {
  const [preview, setPreview] = useState<MachinePreview | null>(null), [port, setPort] = useState(""), [failed, setFailed] = useState(false), [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const allowed = remote.may("view_open"), view = remote.view;
  const close = useCallback(() => setPreview(null), []);
  useEffect(() => { if (!allowed && preview) void preview.close(); }, [allowed, preview]);
  if (!allowed) return null;
  const locked = busy || view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  return <section className="mcs-form" aria-label={t("machines.preview.open")} data-testid="machine-preview">
    {preview && !preview.closed ? <PreviewScreen preview={preview} close={close} /> : <form className="mcs-form" onSubmit={(e) => {
      e.preventDefault(); if (locked) return; setBusy(true); setFailed(false);
      void remote.openPreview(Number(port)).then((p) => {
        if (!here.current) { void p?.close(); return; }
        setPreview(p); setFailed(!p);
      }).catch(() => { if (here.current) setFailed(true); }).finally(() => { if (here.current) setBusy(false); });
    }}>
      <label htmlFor="machine-preview-port" className="mcs-q">{t("machines.preview.port")}</label>
      <input id="machine-preview-port" className="input" type="number" inputMode="numeric" min={1} max={65535} required value={port} disabled={locked} onChange={(e) => setPort(e.target.value)} data-testid="machine-preview-port" />
      <div className="mcs-acts"><button type="submit" className="btn" disabled={locked || !port} data-testid="machine-preview-open">{t("machines.preview.open")}</button></div>
      {failed && <p className="mcs-note warn" role="alert">{t("machines.preview.failed")}</p>}
    </form>}
  </section>;
}
