// New thread on a machine (item 108e, docs/multi-machine.md, parts 5 and 12): a project, an agent, a title and a first message,
// and the machine chip, which names the machine that will take the thread before Start and is never a silent pick: "Freest:
// Mac mini", or the machine the person picked, and a word when that machine has no room and the thread will wait.
//
// It opens from the + menu when its machine chip is on a machine (SessionsSection.tsx): the chip's choice and the agent the
// person pressed are here as they left the menu, and the folder the menu named decides which project is offered first when a
// machine holds the same one (the same remote and first commit). The start is the shared client's: the chip is a receipt, and
// Start recomputes the pick and sends only to the machine and project the person was shown, or says the pick changed and sends
// nothing (`startShown`). The machine starts an ordinary lane in its agent's Ask mode, and its asks are its own, settled once
// there. Nothing here starts anything on this Mac.
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { type Machines, machineOptions, projectChoices, roleLeftOut, startShown, threadOffer } from "@manut/machine-client";
import "./machines.css";
import { t } from "../i18n";
import { inTauri } from "../lib/tauri";
import { detectPastedApiKey } from "../chat/keyBox/detectPastedKey";
import { KeyPasteGuard } from "../chat/keyBox/KeyPasteGuard";
import { getStore } from "../state/store";
import { closeNewMachineThread, openMachineChat, useNewMachineThread } from "./chat";
import { useMachines } from "./client";
import { OperationNote } from "./MachineChat";
import { roleWords } from "./roleWords";

/** A label and its control tied by an id, so a screen reader and a test both find "Agent" as the label of the menu. */
function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="mcn-field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

/** The identity of a local folder (its remote's address and first commit), read by the shell, or null: a folder with none
 *  matches no machine's project by name, only by identity. */
async function folderIdentity(folder: string | null): Promise<{ remote: string; first: string } | null> {
  if (!folder || !inTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<{ remote: string; first: string } | null>("machine_project", { cwd: folder });
  } catch {
    return null;
  }
}

/** What the chip says: the machine named, "Freest: " before the name of the freest, and a word when it has no room. */
function chipWords(offer: ReturnType<typeof threadOffer>, target: string, agent: string, leftOut: readonly string[]): string {
  if (!offer) {
    if (agent === "") return t("machines.new.chipAgent");
    // None fits: the machines that would have, but for what they are kept for, are named so the person knows why (part 14).
    return leftOut.length > 0 ? t("machines.new.noMachineRole", { names: leftOut.map((n) => n.trim() || t("machines.unnamed")).join(", ") }) : t("machines.new.noMachine");
  }
  const name = offer.name.trim() || t("machines.unnamed");
  const named = target === "freest" ? t("machines.chip.freestNamed", { name }) : name;
  // A machine kept for this project is why it came first, so the chip says it.
  const why = offer.kept ? t("machines.chip.kept", { named }) : named;
  return offer.room <= 0 ? `${why} ${t("machines.new.noRoom")}` : why;
}

export function NewMachineThreadForm({ machines, initial, close }: { machines: Machines; initial: { agent: string; target: string; folder: string | null }; close(): void }) {
  useEffect(() => {
    for (const e of machines.entries) void e.remote.refreshProjects();
    return () => {
      for (const e of machines.entries) e.remote.clearOperation();
    };
  }, [machines]);
  const choices = projectChoices(machines);
  const [key, setKey] = useState<string | null>(null);
  const [agent, setAgent] = useState(initial.agent);
  const [target, setTarget] = useState(initial.target === "this" ? "freest" : initial.target);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [pendingChip, setPendingChip] = useState("");
  const [identity, setIdentity] = useState<{ remote: string; first: string } | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void folderIdentity(initial.folder).then((id) => live && setIdentity(id));
    return () => {
      live = false;
    };
  }, [initial.folder]);
  // The project the menu's folder names comes first when a machine holds the same one; else the first offered.
  const own = identity ? choices.find((c) => c.project.identity?.remote === identity.remote && c.project.identity.first === identity.first) : undefined;
  const choice = key === null ? (own ?? choices[0]) : choices.find((c) => c.key === key);
  const agents = new Map(machines.entries.flatMap((e) => (e.remote.view.phase === "paired" ? (e.remote.view.machine?.status.agents.filter((a) => a.ready).map((a) => [a.id, a.name] as const) ?? []) : [])));
  const offer = threadOffer(machines, choice, agent, target);
  const leftOut = offer ? [] : roleLeftOut(machines, choice, agent, target);
  const options = machineOptions(machines, choice);
  const chip = chipWords(offer, target, agent, leftOut);
  const ready = !!offer && !!title.trim() && !!message.trim() && !busy;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!offer || !ready) return;
    setBusy(true);
    setNote(null);
    // What was shown when Start was pressed stays shown while it is in flight.
    setPendingChip(chip);
    const result = await startShown(machines, offer, choice, agent, target, { title, message, ...(model.trim() ? { model: model.trim() } : {}), ...(effort.trim() ? { effort: effort.trim() } : {}) });
    setBusy(false);
    if (result === "done") {
      close();
      const remote = machines.entries.find((en) => en.id === offer.host)?.remote;
      const open = remote?.view.phase === "paired" ? remote.view.open : null;
      if (open) openMachineChat({ host: offer.host, chat: open.view.chat });
    } else if (result === "role") setNote(t("machines.new.roleChanged", { name: offer.name.trim() || t("machines.unnamed") }));
    else setNote(t(result === "changed" ? "machines.new.pickChanged" : "machines.new.startFailed"));
  };
  return (
    <form className="mcn" role="dialog" aria-modal="true" aria-label={t("machines.new.title")} onSubmit={(e) => void submit(e)} data-testid="machine-new-thread">
      <h2>{t("machines.new.title")}</h2>
      <fieldset disabled={busy}>
        <Field label={t("machines.new.project")}>
          {(id) => (
            <select id={id} className="input" value={choice?.key ?? ""} onChange={(e) => setKey(e.target.value)} data-testid="machine-new-project">
              <option value="">{t("machines.new.chooseProject")}</option>
              {choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.project.identity || !c.machine ? c.project.name : t("machines.new.projectOn", { project: c.project.name, machine: c.machine })}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t("machines.new.agent")}>
          {(id) => (
            <select id={id} className="input" value={agent} onChange={(e) => setAgent(e.target.value)} data-testid="machine-new-agent">
              <option value="">{t("machines.new.chooseAgent")}</option>
              {[...agents].map(([agentId, name]) => (
                <option key={agentId} value={agentId}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t("machines.new.machine")}>
          {(id) => (
            <select id={id} className="input" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="machine-new-machine">
              <option value="freest">{t("machines.chip.freest")}</option>
              {options.map((o) => {
                const name = o.name || t("machines.unnamed");
                const why = roleWords(o.role);
                // A machine kept for other projects is greyed with its role, so Start is never offered for a start it would refuse.
                return (
                  <option key={o.id} value={o.id} disabled={o.refuses} data-role={o.role.kind}>
                    {why ? t("machines.role.option", { name, role: why }) : name}
                  </option>
                );
              })}
            </select>
          )}
        </Field>
        <p className="mcn-chip" role="status" data-testid="machine-chip">
          {busy ? pendingChip : chip}
        </p>
        <Field label={t("machines.new.threadTitle")}>{(id) => <input id={id} className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} data-testid="machine-new-title" />}</Field>
        <Field label={t("machines.new.model")}>{(id) => <input id={id} className="input" maxLength={256} value={model} placeholder={t("machines.new.machineDefault")} onChange={(e) => setModel(e.target.value)} />}</Field>
        <Field label={t("machines.new.effort")}>{(id) => <input id={id} className="input" maxLength={256} value={effort} placeholder={t("machines.new.machineDefault")} onChange={(e) => setEffort(e.target.value)} />}</Field>
        <Field label={t("machines.new.firstMessage")}>
          {(id) => (
            <MachineFirstMessageField
              id={id}
              value={message}
              onChange={setMessage}
              onOpenKeyBox={() => {
                close();
                getStore().actions.openSettings("ai");
              }}
            />
          )}
        </Field>
      </fieldset>
      {note && (
        <p className="mcs-note warn" role="alert" data-testid="machine-new-note">
          {note}
        </p>
      )}
      {machines.entries.map((e) => e.remote.view.phase === "paired" && <OperationNote key={e.id} remote={e.remote} />)}
      <div className="mcs-acts">
        <button type="button" className="btn ghost" onClick={close} data-testid="machine-new-cancel">
          {t("machines.new.keep")}
        </button>
        <button type="submit" className="btn dark" disabled={!ready} data-testid="machine-new-start">
          {t("machines.new.start")}
        </button>
      </div>
    </form>
  );
}

function MachineFirstMessageField({
  id,
  value,
  onChange,
  onOpenKeyBox,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  onOpenKeyBox: () => void;
}) {
  const [pastedGuard, setPastedGuard] = useState<{ masked: string; start: number; end: number } | null>(null);
  const catchKey = (incoming: string, el: HTMLTextAreaElement): boolean => {
    if (!incoming) return false;
    const match = detectPastedApiKey(incoming);
    if (!match.detected) return false;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? start;
    setPastedGuard({ masked: match.maskedText, start, end });
    return true;
  };
  return (
    <>
      {pastedGuard !== null && (
        <KeyPasteGuard
          maskedText={pastedGuard.masked}
          onOpenKeyBox={onOpenKeyBox}
          onInsertHidden={(masked) => {
            const s = Math.max(0, Math.min(pastedGuard.start, value.length));
            const e = Math.max(s, Math.min(pastedGuard.end, value.length));
            setPastedGuard(null);
            onChange(`${value.slice(0, s)}${masked}${value.slice(e)}`);
          }}
          onDismiss={() => setPastedGuard(null)}
        />
      )}
      <textarea
        id={id}
        className="input mcs-box"
        maxLength={32000}
        rows={3}
        value={value}
        onChange={(e) => {
          setPastedGuard(null);
          onChange(e.target.value);
        }}
        onPaste={(e) => {
          const pasted = typeof e.clipboardData?.getData === "function" ? e.clipboardData.getData("text/plain") : "";
          if (catchKey(pasted, e.currentTarget)) e.preventDefault();
        }}
        onDrop={(e) => {
          const dropped = typeof e.dataTransfer?.getData === "function" ? e.dataTransfer.getData("text/plain") : "";
          if (catchKey(dropped, e.currentTarget)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        data-testid="machine-new-message"
      />
    </>
  );
}

/** The dialog over whatever is showing while New thread on a machine is open. Escape closes it. */
export function NewMachineThreadSheet() {
  const open = useNewMachineThread();
  const machines = useMachines();
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) closeNewMachineThread();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  if (!open || !machines) return null;
  return (
    <div className="mcn-back" data-testid="machine-new-thread-back">
      <NewMachineThreadForm machines={machines} initial={open} close={closeNewMachineThread} />
    </div>
  );
}
