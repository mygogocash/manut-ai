// Another machine's phone simulators on this desktop (item 277, docs/phone-simulators.md): the same card the phone's page
// has (apps/web/src/app/mac/Simulators.tsx), listed only once the person opens it and every five seconds while it is open
// and in view, started and shut down with Work's passkey, and shown on 108g's picture screen. Erasing one stays on the
// machine itself, so it is not offered here.
import { useCallback, useEffect, useRef, useState } from "react";
import { type MachinePreview, type MacRemote, type SimDevice, type SimListing, simTakesInput, simTextRefusal } from "@manut/machine-client";
import { t } from "../i18n";
import { PreviewScreen } from "./Preview";

const LIST_EVERY_MS = 5000;

/** Why an Android device cannot be sent a text, in the person's words, said before anything is sent. */
function typingNote(text: string): string | null {
  const why = simTextRefusal(text);
  return why === null ? null : t(why === "too_long" ? "machines.sims.tooLong" : "machines.sims.ascii");
}

export function MachineSimulatorsPanel({ remote }: { remote: MacRemote }) {
  const [open, setOpen] = useState(false), [listing, setListing] = useState<SimListing | null>(null), [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<{ device: SimDevice; preview: MachinePreview } | null>(null), [openFailed, setOpenFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Whether the listing shown was asked after the newest Start or Shut down answered here: until one is, the card offers
   *  nothing, since what it shows may be the device as it was before the act. */
  const [current, setCurrent] = useState(true);
  const here = useRef(true);
  /** Each read and each act's answer takes the next number, and `shown` holds the number of the listing shown or of the
   *  newest act's answer: the machine answers listings beside its line, so one asked earlier never replaces a later one. */
  const asked = useRef(0), shown = useRef(0);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const allowed = remote.may("sim_list"), view = remote.view;
  const read = useCallback(async () => {
    const mine = ++asked.current;
    const l = await remote.listSimulators().catch(() => null);
    if (!here.current || mine < shown.current) return;
    shown.current = mine;
    if (l) { setListing(l); setFailed(false); setCurrent(true); } else setFailed(true);
  }, [remote]);
  useEffect(() => {
    if (!open || !allowed) return;
    let gone = false, timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (gone) return;
      if (document.visibilityState === "visible") await read();
      if (!gone) timer = setTimeout(() => void tick(), LIST_EVERY_MS);
    };
    void tick();
    return () => { gone = true; if (timer !== null) clearTimeout(timer); };
  }, [open, allowed, read]);
  useEffect(() => { if (!allowed && preview) { void preview.preview.close(); setPreview(null); } }, [allowed, preview]);
  const close = useCallback(() => setPreview(null), []);
  if (!allowed) return null;
  const locked = busy || !current || view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  const power = async (d: SimDevice, action: "boot" | "shutdown") => {
    if (locked) return;
    setBusy(true);
    try { await remote.powerSimulator(d.id, action); } finally {
      // Whatever the answer, a listing asked before it may have looked before the act: none replaces what the card shows,
      // and the card offers nothing until a listing asked after it has come.
      shown.current = ++asked.current;
      if (here.current) { setCurrent(false); setBusy(false); }
    }
    await read();
  };
  const show = async (d: SimDevice) => {
    if (locked) return;
    setBusy(true); setOpenFailed(false);
    try {
      const p = await remote.openSimulator(d.id);
      if (!here.current) { void p?.close(); return; }
      if (p) setPreview({ device: d, preview: p }); else setOpenFailed(true);
    } catch { if (here.current) setOpenFailed(true); } finally { if (here.current) setBusy(false); }
  };
  const devices = listing?.devices ?? [];
  return <section className="rm-card" aria-label={t("machines.sims.title")} data-testid="machine-simulators">
    <p><strong>{t("machines.sims.title")}</strong></p>
    <p className="help">{t("machines.sims.help")}</p>
    {preview && !preview.preview.closed ? <>
      <p>{preview.device.name}</p>
      {!simTakesInput(preview.device.id) && <p className="help">{t("machines.sims.screenOnly")}</p>}
      <PreviewScreen preview={preview.preview} close={close} controls={simTakesInput(preview.device.id)} closeLabel={t("machines.sims.closeScreen")} typable={typingNote} />
    </> : <>
      <div className="rm-acts"><button type="button" className="btn" aria-expanded={open} data-testid="machine-simulators-toggle" onClick={() => setOpen((v) => !v)}>{t(open ? "machines.sims.close" : "machines.sims.open")}</button></div>
      {open && <div>
        {!listing && !failed && <p className="help" role="status">{t("machines.sims.loading")}</p>}
        {failed && <p role="alert">{t("machines.sims.failed")}</p>}
        {listing && listing.ios === "missing" && listing.android === "missing" && <p>{t("machines.sims.none")}</p>}
        {listing?.ios === "failed" && <p>{t("machines.sims.iosFailed")}</p>}
        {listing?.android === "failed" && <p>{t("machines.sims.androidFailed")}</p>}
        {listing && (listing.ios === "ready" || listing.android === "ready") && !devices.length && <p>{t("machines.sims.empty")}</p>}
        {devices.length > 0 && <ul>
          {devices.map((d) => <li key={d.id} data-testid="machine-simulator">
            <span style={{ overflowWrap: "anywhere" }}>{d.name} <span className="help">{d.system} · {t(`machines.sims.${d.state}`)}</span></span>
            {(d.state === "off" || d.state === "on" || d.state === "starting") && <div className="rm-acts">
              {d.state === "off" && <button type="button" className="btn" disabled={locked} data-testid="machine-simulator-start" onClick={() => void power(d, "boot")}>{t("machines.sims.start")}</button>}
              {d.state === "on" && <button type="button" className="btn" disabled={locked} data-testid="machine-simulator-show" onClick={() => void show(d)}>{t("machines.sims.show")}</button>}
              {(d.state === "on" || d.state === "starting") && <button type="button" className="btn" disabled={locked} data-testid="machine-simulator-stop" onClick={() => void power(d, "shutdown")}>{t("machines.sims.stop")}</button>}
            </div>}
          </li>)}
        </ul>}
        {openFailed && <p role="alert">{t("machines.sims.openFailed")}</p>}
      </div>}
    </>}
  </section>;
}
