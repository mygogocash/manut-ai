// A machine's phone simulators on the phone (item 110, docs/phone-simulators.md): listed only once the person opens the
// card and every five seconds while it is open and in view, started and shut down with Work's passkey, and shown on 108g's
// picture screen (`PreviewScreen`): with Take control and typing for an Android device, as pictures only for an iPhone
// simulator. Erasing one is done on the machine itself, so it is not offered here.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { type MachinePreview, type MacRemote, type SimDevice, type SimListing, simTakesInput, simTextRefusal } from "@manut/machine-client";
import { OWNER_CARD, OWNER_TAP as TAP } from "@manut/ui-kit";
import type { MacStrings } from "../strings/mac";
import { PreviewScreen } from "./Preview";

const COLUMN: CSSProperties = { display: "flex", flexDirection: "column", gap: 8 };
const LIST_EVERY_MS = 5000;

/** Why an Android device cannot be sent a text, in the person's words, said before anything is sent: a character it cannot
 *  type, or more `%s` than one typing takes (item 110a), which the machine would otherwise refuse. */
function typingNote(m: MacStrings, text: string): string | null {
  const why = simTextRefusal(text);
  return why === null ? null : why === "too_long" ? m.sims.tooLong : m.sims.ascii;
}

export function MachineSimulatorsPanel({ m, remote }: { m: MacStrings; remote: MacRemote }) {
  const [open, setOpen] = useState(false), [listing, setListing] = useState<SimListing | null>(null), [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<{ device: SimDevice; preview: MachinePreview } | null>(null), [openFailed, setOpenFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Whether the listing shown was asked after the newest Start or Shut down the card has had answered: until one is, the
   *  card offers nothing, since what it shows may be the device as it was before the act. */
  const [current, setCurrent] = useState(true);
  const here = useRef(true);
  /** The card's sequence (item 110a's review): each read and each act's answer takes the next number, and `shown` holds the
   *  number of the listing shown or of the newest act's answer. The machine answers listings beside its line, so they can
   *  come in any order: one asked before the listing shown, or before an act's answer, never replaces what the card shows. */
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
      // and the card offers nothing until a listing asked after it has come, so it never offers Start again, say, on an
      // iPhone that is starting.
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
  return <section className="box" style={OWNER_CARD} aria-label={m.sims.title} data-testid="machine-simulators">
    <h2 style={{ margin: 0, fontSize: 17 }}>{m.sims.title}</h2>
    <p className="hint" style={{ margin: 0 }}>{m.sims.help}</p>
    {preview && !preview.preview.closed ? <>
      <p style={{ margin: 0, fontWeight: 600 }}>{preview.device.name}</p>
      {!simTakesInput(preview.device.id) && <p className="hint" style={{ margin: 0 }}>{m.sims.screenOnly}</p>}
      <PreviewScreen m={m} preview={preview.preview} close={close} controls={simTakesInput(preview.device.id)} closeLabel={m.sims.closeScreen}
        typable={(text) => typingNote(m, text)} />
    </> : <>
      <div><button type="button" className="btn" style={TAP} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? m.sims.close : m.sims.open}</button></div>
      {open && <div style={COLUMN}>
        {!listing && !failed && <p className="hint" role="status" style={{ margin: 0 }}>{m.sims.loading}</p>}
        {failed && <p role="alert" style={{ margin: 0 }}>{m.sims.failed}</p>}
        {listing && listing.ios === "missing" && listing.android === "missing" && <p style={{ margin: 0 }}>{m.sims.none}</p>}
        {listing?.ios === "failed" && <p style={{ margin: 0 }}>{m.sims.iosFailed}</p>}
        {listing?.android === "failed" && <p style={{ margin: 0 }}>{m.sims.androidFailed}</p>}
        {listing && (listing.ios === "ready" || listing.android === "ready") && !devices.length && <p style={{ margin: 0 }}>{m.sims.empty}</p>}
        {devices.length > 0 && <ul style={{ margin: 0, padding: 0, listStyle: "none", ...COLUMN }}>
          {devices.map((d) => <li key={d.id} style={COLUMN} data-testid="machine-simulator">
            <span style={{ overflowWrap: "anywhere" }}>{d.name}<span className="hint" style={{ display: "block" }}>{d.system} · {m.sims[d.state]}</span></span>
            {(d.state === "off" || d.state === "on" || d.state === "starting") && <div className="chips">
              {d.state === "off" && <button type="button" className="btn" style={TAP} disabled={locked} onClick={() => void power(d, "boot")}>{m.sims.start}</button>}
              {d.state === "on" && <button type="button" className="btn" style={TAP} disabled={locked} onClick={() => void show(d)}>{m.sims.show}</button>}
              {(d.state === "on" || d.state === "starting") && <button type="button" className="btn" style={TAP} disabled={locked} onClick={() => void power(d, "shutdown")}>{m.sims.stop}</button>}
            </div>}
          </li>)}
        </ul>}
        {openFailed && <p role="alert" style={{ margin: 0 }}>{m.sims.openFailed}</p>}
      </div>}
    </>}
  </section>;
}
