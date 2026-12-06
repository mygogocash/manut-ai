// Settings › Machines (item 108e, docs/multi-machine.md, part 12): the machines this desktop paired with, each with its state
// and what this desktop may do there, Pair a machine, Forget and Revoke. The desktop reaches a machine as the browser page
// does, as a device of its own: pairing is the same code, the same four digits typed at the machine and a key made on this
// Mac (the shell's, behind macOS's own sheet), and the machine's own Settings lists it and sets its level.
//
// Nothing here turns anything on: the page is drawn from the shared client's state (src/machines/client.ts), and Pair a machine
// dials out to the relay (or the machine's Tailscale door) only when the person pastes a code. `MachinesView` draws a given
// state so a test can draw any of them; `MachinesPage` reads the app's client.
import { useEffect, useId, useState } from "react";
import type { DownWhy, Machines, MacRemote, MacView, PairFailure } from "@manut/machine-client";
import "./remote.css";
import "../machines/machines.css";
import { type Key, t } from "../i18n";
import { type MachineSummary, type Level, machineSummaries } from "../machines/view";
import { clientEnv, machinesClient, useMachines } from "../machines/client";
import { MachineTerminalPanel } from "../machines/Terminal";
import { MachineEditorPanel } from "../machines/Editor";
import { MachineTelemetry, MachineManagement, UpdateAll } from "../machines/Management";
import { MachineSimulatorsPanel } from "../machines/Simulators";
import { OperationFeedback } from "../machines/MachineChat";
import { roleWords } from "../machines/roleWords";
import { Row } from "./DevRow";

/** Why the page shows no machines at all. */
type Availability = "ok" | "practice" | "window" | "reading" | "failed";

/** The pairing card's state: the code form, a failed pairing, or the step a pairing is at. */
export type PairingView =
  | { readonly phase: "form" }
  | { readonly phase: "failed"; readonly why: PairFailure }
  | { readonly phase: "step"; readonly step: Extract<MacView, { phase: "pairing" }>["step"] };

const LEVEL_WORDS: Record<Level, Key> = { watch: "rm.level.watch", answer: "rm.level.answer", work: "rm.level.work" };

const DOWN_WORDS: Record<DownWhy, Key> = {
  lost: "machines.down.lost",
  mac_away: "machines.down.away",
  busy: "machines.down.busy",
  relay_off: "machines.down.relayOff",
  replaced: "machines.down.replaced",
  closed: "machines.down.lost",
  offline: "machines.down.offline",
  refused: "machines.down.lost",
  unknown_door: "machines.state.forgotten",
  revoked: "machines.state.forgotten",
};

const FAILED_WORDS: Record<PairFailure, Key> = {
  bad_link: "machines.failed.bad_link",
  other_site: "machines.failed.other_site",
  used: "machines.failed.used",
  storage: "machines.failed.storage",
  no_passkeys: "machines.failed.no_passkeys",
  door: "machines.failed.door",
  relay_off: "machines.failed.relay_off",
  unreachable: "machines.failed.unreachable",
  mac_away: "machines.failed.mac_away",
  ended: "machines.failed.ended",
  taken: "machines.failed.taken",
  full: "machines.failed.full",
  passkey_failed: "machines.failed.passkey_failed",
};

/** The words of a machine's state line: where the connection stands, and why it is not there when it is not. */
function stateWords(m: Pick<MachineSummary, "state" | "down">): string {
  switch (m.state) {
    case "live":
      return t("machines.state.live");
    case "connecting":
      return t("machines.state.connecting");
    case "unavailable":
      return t("machines.state.unavailable");
    case "forgotten":
      return t("machines.state.forgotten");
    case "down":
      return t(m.down ? DOWN_WORDS[m.down] : "machines.down.lost");
  }
}

/** What the machine is doing for the person: the chats working and the chats that need an answer. */
function countsWords(m: Pick<MachineSummary, "working" | "needsYou">): string {
  return [m.working > 0 ? t("machines.working", { n: m.working }) : "", m.needsYou > 0 ? t("machines.needs", { n: m.needsYou }) : ""].filter(Boolean).join(", ");
}

export interface MachinesViewProps {
  readonly availability: Availability;
  readonly machines: readonly MachineSummary[];
  /** The pairing card, or null while none is open. */
  readonly pairing: PairingView | null;
  onPair(): void;
  onCode(text: string): void;
  /** Back to the code form after a failure. */
  onAgain(): void;
  onCancel(): void;
  /** The passkey step's button: it calls the shell's sheet at once, so it must be called straight from the tap. */
  onMakeKey(): void;
  onForget(id: string): void;
  onRevoke(id: string, device: string): void;
  /** What a Forget or a Revoke said when it did not go through, by machine id. */
  readonly notes?: Readonly<Record<string, string>>;
  readonly client?: Machines;
}

function CodeForm({ onCode, onCancel, help }: { onCode(text: string): void; onCancel(): void; help: string }) {
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const id = useId();
  return (
    <form
      className="rm-code"
      onSubmit={(e) => {
        e.preventDefault();
        if (sent || !text.trim()) return;
        setSent(true);
        onCode(text);
      }}
    >
      <label htmlFor={id} className="rm-lab">
        {t("machines.code")}
      </label>
      <div className="rm-code-row">
        <input id={id} className="input rm-code-in mc-wide" value={text} disabled={sent} autoComplete="off" spellCheck={false} aria-describedby={`${id}-help`} onChange={(e) => setText(e.target.value)} data-testid="machines-code" />
        <button type="submit" className="btn dark" disabled={sent || !text.trim()} data-testid="machines-code-send">
          {t("machines.codeSend")}
        </button>
        <button type="button" className="btn" onClick={onCancel} data-testid="machines-cancel">
          {t("machines.cancel")}
        </button>
      </div>
      <span id={`${id}-help`} className="help">
        {help}
      </span>
    </form>
  );
}

function PairingCard({ view, onCode, onAgain, onCancel, onMakeKey }: { view: PairingView } & Pick<MachinesViewProps, "onCode" | "onAgain" | "onCancel" | "onMakeKey">) {
  if (view.phase === "form") {
    return (
      <div className="rm-card" data-testid="machines-pairing">
        <CodeForm onCode={onCode} onCancel={onCancel} help={t("machines.codeHelp")} />
      </div>
    );
  }
  if (view.phase === "failed") {
    return (
      <div className="rm-card" role="alert" data-testid="machines-pairing">
        <p>{t(FAILED_WORDS[view.why])}</p>
        <div className="rm-acts">
          <button type="button" className="btn" onClick={onAgain} data-testid="machines-again">
            {t("machines.again")}
          </button>
          <button type="button" className="btn ghost" onClick={onCancel}>
            {t("machines.cancel")}
          </button>
        </div>
      </div>
    );
  }
  const step = view.step;
  if (step.step === "connecting" || step.step === "finishing") {
    return (
      <div className="rm-card" role="status" data-testid="machines-pairing">
        <p>{t(step.step === "connecting" ? "machines.connecting" : "machines.finishing")}</p>
      </div>
    );
  }
  if (step.step === "digits") {
    return (
      <div className="rm-card" data-testid="machines-pairing">
        <p>{t("machines.digits")}</p>
        <p className="mc-digits" aria-label={t("machines.digitsSpoken", { digits: step.digits.split("").join(" ") })} data-testid="machines-digits">
          {step.digits}
        </p>
        <span className="help">{t("machines.digitsHelp")}</span>
      </div>
    );
  }
  return (
    <div className="rm-card" data-testid="machines-pairing">
      <p>{t("machines.passkey")}</p>
      {step.cancelled && (
        <p className="help" role="status">
          {t("machines.passkeyClosed")}
        </p>
      )}
      <div className="rm-acts">
        <button type="button" className="btn dark" onClick={onMakeKey} data-testid="machines-make-key">
          {t("machines.makeKey")}
        </button>
      </div>
    </div>
  );
}

function MachineRow({ machine, note, onForget, onRevoke, client }: { machine: MachineSummary; note?: string; client?: Machines } & Pick<MachinesViewProps, "onForget" | "onRevoke">) {
  const [asking, setAsking] = useState<"forget" | "revoke" | null>(null);
  const [device, setDevice] = useState("");
  const id = useId();
  const name = machine.name ?? t("machines.unnamed");
  const hints = [stateWords(machine), machine.role ? roleWords(machine.role) ?? "" : "", machine.level ? t("machines.holds", { level: t(LEVEL_WORDS[machine.level]) }) : "", countsWords(machine)].filter(Boolean).join(" · ");
  return (
    <div className="mc-row" data-testid="machine-row" data-machine={machine.id} data-state={machine.state}>
      <Row title={name} hint={hints}>
        <span className="st-pair">
          {machine.canRevoke && (
            <button type="button" className="btn" aria-expanded={asking === "revoke"} disabled={machine.busy} onClick={() => setAsking(asking === "revoke" ? null : "revoke")} data-testid="machine-revoke">
              {t("machines.revoke")}
            </button>
          )}
          <button type="button" className="btn" aria-expanded={asking === "forget"} disabled={machine.busy} onClick={() => setAsking(asking === "forget" ? null : "forget")} data-testid="machine-forget">
            {t("machines.forget")}
          </button>
        </span>
      </Row>
      {machine.info && <MachineTelemetry info={machine.info} lastSeen={machine.lastSeen ?? null} live={machine.state === "live"} road={machine.road ?? null} />}
      {client && client.entries.find((e) => e.id === machine.id) && <MachineManagement id={machine.id} machines={client} remote={client.entries.find((e) => e.id === machine.id)!.remote} />}
      {client?.entries.find((e) => e.id === machine.id) && <MachineSimulatorsPanel remote={client.entries.find((e) => e.id === machine.id)!.remote} />}
      {client?.entries.find((e) => e.id === machine.id) && <MachineTerminalPanel remote={client.entries.find((e) => e.id === machine.id)!.remote} name={name} />}
      {client?.entries.find((e) => e.id === machine.id) && <MachineEditorPanel remote={client.entries.find((e) => e.id === machine.id)!.remote} name={name} />}
      {asking === "forget" && (
        <div className="rm-card" role="group" aria-label={t("machines.forgetTitle", { machine: name })} data-testid="machine-forget-card">
          <p>{t("machines.forgetTitle", { machine: name })}</p>
          <span className="help">{t("machines.forgetBody")}</span>
          <div className="rm-acts">
            <button type="button" className="btn dark" disabled={machine.busy} onClick={() => onForget(machine.id)} data-testid="machine-forget-yes">
              {t("machines.forgetConfirm")}
            </button>
            <button type="button" className="btn ghost" onClick={() => setAsking(null)}>
              {t("machines.keep")}
            </button>
          </div>
        </div>
      )}
      {asking === "revoke" && machine.canRevoke && (
        <form
          className="rm-card"
          onSubmit={(e) => {
            e.preventDefault();
            onRevoke(machine.id, device.trim());
          }}
          data-testid="machine-revoke-card"
        >
          <label htmlFor={`${id}-device`} className="rm-lab">
            {t("machines.revokeDevice")}
          </label>
          <input id={`${id}-device`} className="input rm-code-in mc-wide" value={device} autoComplete="off" spellCheck={false} onChange={(e) => setDevice(e.target.value)} data-testid="machine-revoke-device" />
          <span className="help">{t("machines.revokeBody")}</span>
          <div className="rm-acts">
            <button type="submit" className="btn dark" disabled={machine.busy} data-testid="machine-revoke-yes">
              {t("machines.revokeConfirm")}
            </button>
            <button type="button" className="btn ghost" onClick={() => setAsking(null)}>
              {t("machines.keep")}
            </button>
          </div>
        </form>
      )}
      {note && (
        <p className="help mc-note" role="status" data-testid="machine-note">
          {note}
        </p>
      )}
      {machine.operation && <OperationFeedback operation={machine.operation} />}
    </div>
  );
}

const UNAVAILABLE_WORDS: Record<Exclude<Availability, "ok">, Key> = {
  practice: "machines.practice",
  window: "machines.window",
  reading: "machines.reading",
  failed: "machines.readFailed",
};

export function MachinesView(props: MachinesViewProps) {
  const { availability, machines, pairing } = props;
  const ok = availability === "ok";
  return (
    <div className="st-page rm mc" data-testid="machines-page">
      <div className="st-gh st-gh0 st-gh-title">{t("set.machines")}</div>
      <div className="st-note">{t("machines.intro")}</div>
      {!ok && (
        <div className="st-note" role="status" data-testid="machines-unavailable">
          {t(UNAVAILABLE_WORDS[availability])}
        </div>
      )}
      {ok && (
        <>
          {props.client && machines.length > 0 && <UpdateAll machines={props.client} />}
          <div className="st-gh">{t("machines.paired")}</div>
          <div className="st-grp">
            {machines.length === 0 && !pairing && <div className="st-note mc-none">{t("machines.none")}</div>}
            {machines.map((m) => (
              <MachineRow key={m.id} machine={m} {...(props.notes?.[m.id] ? { note: props.notes[m.id] } : {})} onForget={props.onForget} onRevoke={props.onRevoke} client={props.client} />
            ))}
            {pairing ? (
              <div className="mc-pairing">
                <PairingCard view={pairing} onCode={props.onCode} onAgain={props.onAgain} onCancel={props.onCancel} onMakeKey={props.onMakeKey} />
              </div>
            ) : (
              <div className="mc-pair">
                <button type="button" className="btn dark" onClick={props.onPair} data-testid="machines-pair">
                  {t("machines.pair")}
                </button>
                <span className="help">{t("machines.pairHint")}</span>
              </div>
            )}
          </div>
          {machines.length > 0 && <div className="st-note">{t("machines.levels")}</div>}
        </>
      )}
    </div>
  );
}

/** The pairing card's state from the shared client: the pairing it started, if the person opened one. */
function pairingOf(machines: Machines, open: boolean): { view: PairingView | null; remote: Machines["current"] } {
  if (!open || machines.selected !== null) return { view: null, remote: null };
  const remote = machines.current;
  const view = remote?.view;
  if (!remote || !view) return { view: null, remote: null };
  if (view.phase === "unpaired") return { view: view.failed ? { phase: "failed", why: view.failed } : { phase: "form" }, remote };
  if (view.phase === "pairing") return { view: { phase: "step", step: view.step }, remote };
  return { view: null, remote };
}

/** Self-revoke can drop the channel before its answer arrives; only say Asked after the request could be sent. */
export async function revokeMachine(remote: MacRemote, device: string): Promise<Key> {
  const own = !device || device === remote.deviceId;
  const view = remote.view;
  if (!remote.may("revoke", {}, own) || view.phase !== "paired" || view.operation.busy || view.operation.confirm || view.forgetting) return "machines.revokeFailed";
  const answer = await remote.revoke(own ? (remote.deviceId ?? "") : device);
  return own ? "machines.revokeAsked" : answer?.t === "done" ? "machines.revoked" : "machines.revokeFailed";
}

export function MachinesPage() {
  const env = clientEnv();
  const machines = useMachines();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  useEffect(() => {
    // Opening the page builds the client (it reads the keychain item and dials only machines already paired).
    machinesClient();
  }, []);
  const availability: Availability = typeof env === "string" ? env : !machines || !machines.ready ? "reading" : machines.failed ? "failed" : "ok";
  const { view, remote } = machines ? pairingOf(machines, open) : { view: null, remote: null };
  // A pairing that finished leaves the card: the machine is a row now.
  useEffect(() => {
    if (open && machines?.ready && machines.selected !== null) setOpen(false);
  }, [open, machines?.ready, machines?.selected]);
  const entry = (id: string) => machines?.entries.find((e) => e.id === id)?.remote;
  return (
    <MachinesView
      availability={availability}
      machines={machineSummaries(machines)}
      pairing={view}
      notes={notes}
      client={machines ?? undefined}
      onPair={() => {
        if (!machines) return;
        setOpen(true);
        if (machines.selected !== null || !machines.current) machines.pairAnother();
      }}
      onCode={(text) => void remote?.pair(text)}
      onAgain={() => remote?.again()}
      onCancel={() => setOpen(false)}
      onMakeKey={() => {
        const v = remote?.view;
        if (v?.phase === "pairing" && v.step.step === "passkey") v.step.make();
      }}
      onForget={(id) => {
        void entry(id)
          ?.forget()
          .then((done) => setNotes((n) => (done ? Object.fromEntries(Object.entries(n).filter(([k]) => k !== id)) : { ...n, [id]: t("machines.forgetFailed") })));
      }}
      onRevoke={(id, device) => {
        const remote = entry(id);
        if (!remote) return;
        void revokeMachine(remote, device).then((note) => setNotes((n) => ({ ...n, [id]: t(note) })));
      }}
    />
  );
}
