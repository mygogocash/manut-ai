// The Code page's phone simulators (item 110, docs/phone-simulators.md): this Mac's iPhone simulators and Android virtual
// devices, started with no window, shown as pictures in the band, shut down, and erased while off. Closed until the person
// opens it: before that only the shell's file checks run (`simulators_found`), since listing starts Apple's simulator
// service and adb's server, which a visit to a page should not. Open, it lists every five seconds while the window is in
// front, and the one device shown gets a picture a second after the last arrived, kept in memory as one Blob address,
// released when replaced or gone, as 108g's screens keep theirs.
//
// None of these presses asks: a simulator is a pretend phone on this Mac, and starting, showing, tapping, shutting down
// and erasing it are local and can be made again. Erase is offered only while a device is off, behind its own confirm.
// Nothing here installs on a real phone or publishes.
import { type ReactNode, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@manut/ui-kit";
import { type Key, t } from "../i18n";
import { simTakesInput } from "@manut/machine-client";
import { type Device, type Found, type Listing, type SimulatorShell, refusal, simulatorShell, typingRefusal } from "./shell";
import { followAppShellHolds, simulatorHolds } from "./holds";
import "./sims.css";

const LIST_EVERY_MS = 5000;
const PICTURE_AFTER_MS = 1000;

export type Act = "start" | "stop" | "erase";
const FAILED: Record<Act, Key> = { start: "sims.failed.start", stop: "sims.failed.stop", erase: "sims.failed.erase" };
const STATE: Record<Device["state"], Key> = { off: "sims.state.off", starting: "sims.state.starting", on: "sims.state.on", stopping: "sims.state.stopping", busy: "sims.state.busy" };
const TONE: Record<Device["state"], string> = { off: "", starting: "run", on: "ok", stopping: "run", busy: "warn" };

/** The band, or nothing where there is no shell to ask (the web demo). The shell is made once for the band's life: a new
 *  one at each render of the page would start its listing and its screen's pictures over each time. */
export function SimulatorsBand({ shell: given }: { shell?: SimulatorShell | null }) {
  const [shell] = useState(() => (given === undefined ? simulatorShell() : given));
  if (!shell) return null;
  return <Band shell={shell} />;
}

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

function Band({ shell }: { shell: SimulatorShell }) {
  const [found, setFound] = useState<Found | null>(null);
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<Listing | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [notes, setNotes] = useState<Readonly<Record<string, Key>>>({});
  // Draws again when a phone takes or lets go of control of one of these simulators.
  useSyncExternalStore((run) => simulatorHolds.subscribe(run), () => simulatorHolds.version, () => 0);
  // The shell says which simulators a phone holds since item 206j, when it answers the phone's view itself.
  useEffect(() => { followAppShellHolds(); }, []);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  useEffect(() => {
    void shell.found().then((f) => { if (here.current) setFound(f); }, () => { if (here.current) setFound({ ios: false, android: false }); });
  }, [shell]);

  const read = useCallback(async () => {
    try {
      const l = await shell.list();
      if (!here.current) return;
      setListing(l); setListFailed(false);
      // A device shown that is no longer on stops being shown; its picture goes with it.
      setShown((id) => (id && l.devices.some((d) => d.id === id && d.state === "on") ? id : null));
    } catch {
      if (here.current) setListFailed(true);
    }
  }, [shell]);

  useEffect(() => {
    if (!open) return;
    let gone = false, timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (gone) return;
      if (visible()) await read();
      if (!gone) timer = setTimeout(() => void tick(), LIST_EVERY_MS);
    };
    void tick();
    return () => { gone = true; if (timer !== null) clearTimeout(timer); };
  }, [open, read]);

  const act = async (device: Device, what: Act) => {
    setAsking(null);
    setBusy((b) => new Set(b).add(device.id));
    setNotes(({ [device.id]: _, ...rest }) => rest);
    try {
      await shell[what](device.id);
    } catch (error) {
      const word = refusal(error);
      if (here.current) setNotes((n) => ({ ...n, [device.id]: word === "busy" ? "sims.failed.busy" : FAILED[what] }));
    } finally {
      if (here.current) setBusy((b) => { const next = new Set(b); next.delete(device.id); return next; });
    }
    if (what === "stop" && shown === device.id) setShown(null);
    await read();
  };

  return (
    <SimulatorsView
      found={found}
      open={open}
      listing={listing}
      listFailed={listFailed}
      shown={shown}
      asking={asking}
      busy={busy}
      notes={notes}
      held={(id) => simulatorHolds.has(id)}
      onOpen={() => setOpen((v) => !v)}
      onAct={(d, what) => void act(d, what)}
      onShow={(id) => setShown((cur) => (cur === id ? null : id))}
      onAsk={(id) => setAsking((cur) => (cur === id ? null : id))}
      screen={(d) => <Screen shell={shell} device={d} />}
    />
  );
}

export interface SimulatorsViewProps {
  found: Found | null;
  open: boolean;
  listing: Listing | null;
  listFailed: boolean;
  shown: string | null;
  asking: string | null;
  busy: ReadonlySet<string>;
  notes: Readonly<Record<string, Key>>;
  /** Whether a paired phone holds control of this device now. */
  held: (id: string) => boolean;
  onOpen(): void;
  onAct(device: Device, what: Act): void;
  onShow(id: string): void;
  /** Opens or closes the Erase confirm for a device; null closes it. */
  onAsk(id: string | null): void;
  screen(device: Device): ReactNode;
}

/** What the band shows for its state: pure, so every state is drawn by a test. Each device offers only what its state
 *  allows: Start and Erase while off, Show and Shut down while on, Shut down while starting, nothing while busy or
 *  stopping. Nothing here installs on a real phone or publishes. */
export function SimulatorsView(p: SimulatorsViewProps) {
  const { found, open, listing, listFailed, shown, asking, busy, notes } = p;
  const any = !!found && (found.ios || found.android);
  const toolsLine: Key | null = !found ? null : found.ios && found.android ? "sims.both" : found.ios ? "sims.onlyIos" : found.android ? "sims.onlyAndroid" : null;
  const devices = listing?.devices ?? [];
  const ios = devices.filter((d) => d.platform === "ios"), android = devices.filter((d) => d.platform === "android");
  return (
    <section className="sims" aria-labelledby="sims-h" data-testid="sims">
      <div className="band">
        <span id="sims-h">{t("sims.title")}</span>
        {any && (
          <Button aria-expanded={open} testId="sims-open" onClick={p.onOpen}>
            {open ? t("sims.close") : t("sims.open")}
          </Button>
        )}
      </div>
      {found && !any && <p className="none" data-testid="sims-none">{t("sims.none")}</p>}
      {any && !open && toolsLine && <p className="none">{t(toolsLine)} {t("sims.closedHint")}</p>}
      {open && (
        <>
          {!listing && !listFailed && <p className="none" role="status">{t("sims.loading")}</p>}
          {listFailed && <p className="none" role="alert" data-tone="err">{t("sims.failed.list")}</p>}
          {listing?.ios === "failed" && <p className="none">{t("sims.iosFailed")}</p>}
          {listing?.ios === "ready" && !ios.length && <p className="none">{t("sims.iosEmpty")}</p>}
          {listing?.android === "failed" && <p className="none">{t("sims.androidFailed")}</p>}
          {listing?.android === "ready" && !android.length && <p className="none">{t("sims.androidEmpty")}</p>}
          {devices.length > 0 && (
            <ul className="sims-list" aria-label={t("sims.title")}>
              {devices.map((d) => (
                <li key={d.id} className="sims-item" data-testid={`sims-row-${d.platform}`}>
                  <div className="sims-row">
                    <div className="sims-name">
                      {d.name}
                      <small>{d.system}</small>
                    </div>
                    <span className={`tag ${TONE[d.state]}`.trim()} data-testid="sims-state">{t(STATE[d.state])}</span>
                    <div className="sims-acts">
                      {d.state === "off" && <Button disabled={busy.has(d.id)} onClick={() => p.onAct(d, "start")}>{t("sims.start")}</Button>}
                      {d.state === "on" && (
                        <Button aria-pressed={shown === d.id} onClick={() => p.onShow(d.id)}>
                          {shown === d.id ? t("sims.hide") : t("sims.show")}
                        </Button>
                      )}
                      {(d.state === "on" || d.state === "starting") && <Button disabled={busy.has(d.id)} onClick={() => p.onAct(d, "stop")}>{t("sims.stop")}</Button>}
                      {d.state === "off" && (
                        <Button disabled={busy.has(d.id)} aria-expanded={asking === d.id} onClick={() => p.onAsk(d.id)}>
                          {simTakesInput(d.id) ? t("sims.eraseStart") : t("sims.erase")}
                        </Button>
                      )}
                    </div>
                  </div>
                  {asking === d.id && d.state === "off" && (
                    <div className="sims-ask" role="group" aria-label={simTakesInput(d.id) ? t("sims.eraseStart") : t("sims.erase")}>
                      <p>{t(simTakesInput(d.id) ? "sims.eraseAskAndroid" : "sims.eraseAsk", { name: d.name })}</p>
                      {/* the confirm of an erase is the kit's danger button, and the way back its quiet one */}
                      <Button kind="danger" testId="sims-erase-yes" onClick={() => p.onAct(d, "erase")}>{simTakesInput(d.id) ? t("sims.eraseStart") : t("sims.erase")}</Button>
                      <Button kind="quiet" onClick={() => p.onAsk(null)}>{t("sims.cancel")}</Button>
                    </div>
                  )}
                  {p.held(d.id) && <p className="sims-note" role="status" data-testid="sims-held">{t("sims.held")}</p>}
                  {notes[d.id] && <p className="sims-note" role="alert" data-tone="err">{t(notes[d.id]!)}</p>}
                  {shown === d.id && d.state === "on" && p.screen(d)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** One device's screen: a picture a second after the last arrived, while shown and the window is in front. Taps and typing
 *  on an Android device; an iPhone simulator is pictures only. */
function Screen({ shell, device }: { shell: SimulatorShell; device: Device }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<Key | null>(null);
  const textId = useId();
  const taps = simTakesInput(device.id);
  useEffect(() => {
    let gone = false, timer: ReturnType<typeof setTimeout> | null = null, current: string | null = null;
    const erase = () => { if (current) URL.revokeObjectURL(current); current = null; };
    const poll = async () => {
      if (gone) return;
      if (visible()) {
        try {
          const p = await shell.picture(device.id);
          if (gone) return;
          erase();
          current = URL.createObjectURL(new Blob([p.bytes as Uint8Array<ArrayBuffer>], { type: "image/png" }));
          setUrl(current); setFailed(false);
        } catch {
          if (!gone) setFailed(true);
        }
      }
      if (!gone) timer = setTimeout(() => void poll(), PICTURE_AFTER_MS);
    };
    void poll();
    return () => { gone = true; if (timer !== null) clearTimeout(timer); erase(); };
  }, [shell, device.id]);

  const send = async (input: Parameters<SimulatorShell["input"]>[1]) => {
    setNote(null);
    // Typing that may have arrived in part says so, so the person looks before sending it again; a device still busy with the
    // last press and typing with too many `%s` say so too (item 110a), since each can simply be sent again or split.
    try { await shell.input(device.id, input); return true; } catch (error) {
      const word = refusal(error);
      setNote(word === "uncertain" ? "sims.failed.uncertain" : word === "busy" ? "sims.failed.busy" : word === "too_long" ? "sims.tooLong" : "sims.failed.input");
      return false;
    }
  };
  return (
    <div className="sims-screen" data-testid="sims-screen">
      {failed && <p className="sims-note" role="alert" data-tone="err">{t("sims.failed.screen")}</p>}
      {!url && !failed && <p className="sims-note" role="status">{t("sims.waiting")}</p>}
      {url && (
        <img
          src={url}
          alt={t("sims.screen", { name: device.name })}
          data-taps={taps ? "true" : "false"}
          onClick={(e) => {
            if (!taps) return;
            const r = e.currentTarget.getBoundingClientRect();
            const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
            if (r.width && r.height && x >= 0 && x < 1 && y >= 0 && y < 1) void send({ kind: "click", x, y });
          }}
        />
      )}
      <p className="sims-note">{taps ? t("sims.tapHint") : t("sims.iosHint")}</p>
      {taps && (
        <form
          className="sims-type"
          onSubmit={(e) => {
            e.preventDefault();
            // One typing at a time: a second press while the first is on its way would type it twice.
            if (sending) return;
            const why = typingRefusal(text);
            if (why) { setNote(why === "too_long" ? "sims.tooLong" : "sims.ascii"); return; }
            const sent = text;
            setSending(true);
            // What the person typed while it was on its way stays: only the words sent are cleared.
            void send({ kind: "text", text: sent }).then((ok) => { if (ok) setText((now) => (now === sent ? "" : now)); }).finally(() => setSending(false));
          }}
        >
          <label htmlFor={textId}>{t("sims.text")}</label>
          <input id={textId} className="input" value={text} maxLength={4096} onChange={(e) => { setText(e.target.value); setNote(null); }} />
          <Button type="submit" disabled={!text} busy={sending}>{t("sims.send")}</Button>
        </form>
      )}
      {note && <p className="sims-note" role="alert" data-tone="err">{t(note)}</p>}
    </div>
  );
}
