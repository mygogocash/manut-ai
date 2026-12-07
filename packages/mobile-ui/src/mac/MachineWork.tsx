// A machine's work forms: send a message, start a chat, revoke a device, and a picture in a reply. Item 335b moved them here
// from apps/web/src/app/mac/MachineWork.tsx, which names them back, so the web's Your Mac tab and the phone's frame draw
// the same forms.
import { useEffect, useId, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { OWNER_CARD as CARD, OWNER_TAP as TAP } from "@manut/ui-kit";
import type { MacStrings } from "../strings/mac";
import { type Machines, MacRemote, type Operation, machineOptions, projectChoices, roleLeftOut, startShown, threadOffer, type RoleView } from "@manut/machine-client";

const H2: CSSProperties = { margin: 0, fontSize: 17, fontWeight: 600 };
// A text box is a few lines tall, so it needs the room above and below that a one-line input gets from its height.
const BOX: CSSProperties = { padding: "8px 12px", resize: "vertical" };
// The message form's send button is 48 points tall, as the chat's composer beside it is (item 335e). OWNER_TAP holds a
// button at 44, which is right for the other owner buttons, so this form raises its own: a stylesheet rule could not, as
// the inline height wins over it (item 501).
const SEND: CSSProperties = { ...TAP, minHeight: 48 };

/// What a machine is kept for in words (part 14), or null for Anything, which says nothing.
const roleWords = (m: MacStrings, role: RoleView) => role.kind === "any" ? null : role.kind === "named" ? m.roleNamed : role.names.length > 0 ? m.roleProjects(role.names.join(", ")) : m.roleProjectsNone;

/// A label and its control tied by an id rather than by nesting, so a screen reader and a test both find "Agent" as the
/// label of the menu: a label that wraps a menu takes the menu's options into its own words.
function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label>{children(id)}</div>;
}

/// The words a pending or finished operation leaves, and the Confirm button of a passkey prompt the browser closed.
export function OperationNote({ m, operation }: { m: MacStrings; operation: Operation }) {
  return <>{operation.note && <p role="status">{operation.note === "done" ? m.actionDone : operation.note === "no_answer" ? m.actionUnknown : m.notes[operation.note]}</p>}
    {operation.confirm && <button className="btn" style={TAP} type="button" onClick={operation.confirm}>{m.confirm}</button>}</>;
}

/// Revoke, as 108c's `revoke` allows it: this browser's own record on the machine with no passkey, another device's
/// with one. Offered only while the machine's own answer to `status` says this connection may.
export function MachineActions({ m, remote, forget }: { m: MacStrings; remote: MacRemote; forget?: ReactNode }) {
  const [revoke, setRevoke] = useState(false), [device, setDevice] = useState("");
  const view = remote.view;
  if (view.phase !== "paired") return <>{forget}</>;
  const locked = view.operation.busy || !!view.operation.confirm;
  // One wrapping row: the two buttons side by side, and each panel they open on a row of its own.
  return <div className="chips" style={{ alignItems: "flex-start" }}>
    {remote.may("revoke") && <button className="btn" style={TAP} type="button" aria-expanded={revoke} onClick={() => setRevoke(!revoke)}>{m.revoke}</button>}
    {forget}
    {revoke && remote.may("revoke") && <form onSubmit={(e) => { e.preventDefault(); void remote.revoke(device.trim() || remote.deviceId!); }} style={{ flex: "1 1 100%", display: "flex", flexDirection: "column", gap: 8 }}>
      <Field label={m.revokeDevice}>{(id) => <input id={id} className="input" value={device} disabled={locked} onChange={(e) => setDevice(e.target.value)} autoComplete="off" spellCheck={false} />}</Field>
      <p className="hint">{m.revokeBody}</p>
      <div><button className="btn" style={TAP} disabled={locked} type="submit">{m.revokeConfirm}</button></div>
    </form>}
  </div>;
}

/// A message to the open coding chat, through 108c's `send`: it waits behind a turn or an ask on the machine and never
/// answers one. Shown only where the machine says this connection may send.
export function SendMessage({ m, remote }: { m: MacStrings; remote: MacRemote }) {
  const [text, setText] = useState("");
  if (!remote.may("send")) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const result = await remote.sendMessage(text);
    if (result?.t === "done") setText("");
  };
  const view = remote.view;
  const locked = view.phase !== "paired" || view.operation.busy || !!view.operation.confirm;
  return <form onSubmit={(e) => void submit(e)} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
    <Field label={m.messageLabel}>{(id) => <textarea id={id} className="input" style={BOX} value={text} disabled={locked} onChange={(e) => setText(e.target.value)} maxLength={32000} rows={3} />}</Field>
    <div><button type="submit" className="btn dark" style={SEND} disabled={!text.trim() || locked}>{m.sendMessage}</button></div>
  </form>;
}

/// A picture of a chat, read when the person asks and shown from memory only: its object address is let go when it
/// goes from the screen, and nothing of it is written anywhere.
export function Picture({ m, remote, message, index, name }: { m: MacStrings; remote: MacRemote; message: string; index: number; name: string }) {
  const [url, setUrl] = useState<string | null>(null), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const live = remote.may("picture");
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => { if (!live) setUrl(null); }, [live]);
  const read = async () => {
    setBusy(true); setFailed(false);
    const blob = await remote.picture(message, index);
    if (blob && remote.may("picture")) setUrl(URL.createObjectURL(blob)); else setFailed(true);
    setBusy(false);
  };
  return <div>{url ? <img src={url} alt={name} style={{ maxWidth: "100%", maxHeight: "60vh", objectFit: "contain" }} />
    : live && <button type="button" className="btn" style={TAP} disabled={busy} onClick={() => void read()}>{m.showPicture(name)}</button>}
    {failed && <p role="status">{m.pictureFailed}</p>}</div>;
}

/// New thread (part 5): a project, an agent and the first message, and the machine chip, which names the machine that
/// will take the thread before Start and is never a silent pick. Start sends exactly what the chip showed, or says the
/// pick changed (`startShown`).
export function NewThread({ m, machines, close, message: first = "" }: { m: MacStrings; machines: Machines; close: () => void; /** The first message, where something (Home's microphone, item 346b) already has the words. */ message?: string }) {
  useEffect(() => {
    for (const e of machines.entries) void e.remote.refreshProjects();
    return () => { for (const e of machines.entries) e.remote.clearOperation(); };
  }, [machines]);
  const choices = projectChoices(machines);
  const [key, setKey] = useState<string | null>(choices[0]?.key ?? null), [agent, setAgent] = useState(""), [target, setTarget] = useState("freest");
  const [title, setTitle] = useState(""), [message, setMessage] = useState(first), [model, setModel] = useState(""), [effort, setEffort] = useState("");
  const [busy, setBusy] = useState(false), [note, setNote] = useState<string | null>(null);
  const firstKey = choices[0]?.key;
  useEffect(() => { if (key === null && firstKey) setKey(firstKey); }, [key, firstKey]);
  const choice = key === null ? choices[0] : choices.find((c) => c.key === key);
  const [pendingChip, setPendingChip] = useState("");
  const agents = new Map(machines.entries.flatMap((e) => e.remote.view.phase === "paired" ? e.remote.view.machine?.status.agents.filter((a) => a.ready).map((a) => [a.id, a.name] as const) ?? [] : []));
  const offer = threadOffer(machines, choice, agent, target);
  const leftOut = offer ? [] : roleLeftOut(machines, choice, agent, target);
  const options = machineOptions(machines, choice);
  const named = offer ? target === "freest" ? m.freestNamed(offer.name) : offer.name : "";
  // A machine kept for this project is why it came first, so the chip says it; none fitting names the machines its roles left out.
  const chip = offer ? `${offer.kept ? m.chipKept(named) : named}${offer.room <= 0 ? ` ${m.noRoom}` : ""}` : agent === "" ? m.chipAgent : leftOut.length > 0 ? m.noMachineRole(leftOut.join(", ")) : m.noMachine;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!offer || !title.trim() || !message.trim() || busy) return;
    setBusy(true); setNote(null);
    setPendingChip(chip);
    const result = await startShown(machines, offer, choice, agent, target, { title, message, ...(model.trim() ? { model: model.trim() } : {}), ...(effort.trim() ? { effort: effort.trim() } : {}) });
    setBusy(false);
    if (result === "done") close(); else setNote(result === "role" ? m.roleChanged(offer.name) : result === "changed" ? m.pickChanged : m.startFailed);
  };
  return <section className="box" style={CARD} aria-label={m.newThread}>
    <h2 style={H2}>{m.newThread}</h2>
    <form onSubmit={(e) => void submit(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
        <Field label={m.project}>{(id) => <select id={id} className="input" value={choice?.key ?? ""} onChange={(e) => setKey(e.target.value)}><option value="">{m.chooseProject}</option>{choices.map((c) => <option key={c.key} value={c.key}>{c.project.identity || !c.machine ? c.project.name : m.projectOn(c.project.name, c.machine)}</option>)}</select>}</Field>
        <Field label={m.agent}>{(id) => <select id={id} className="input" value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">{m.chooseAgent}</option>{[...agents].map(([agentId, name]) => <option key={agentId} value={agentId}>{name}</option>)}</select>}</Field>
        <Field label={m.machine}>{(id) => <select id={id} className="input" value={target} onChange={(e) => setTarget(e.target.value)}><option value="freest">{m.freest}</option>{options.map((o, i) => { const name = o.name ?? m.machineNumber(i + 1), why = roleWords(m, o.role);
          // Greyed when kept for other projects, so Start is never offered for a start the machine would refuse.
          return <option key={o.id} value={o.id} disabled={o.refuses}>{why ? m.roleOption(name, why) : name}</option>; })}</select>}</Field>
        <p role="status" className="tag" data-testid="machine-chip">{busy ? pendingChip : chip}</p>
        <Field label={m.threadTitle}>{(id) => <input id={id} className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label={m.model}>{(id) => <input id={id} className="input" maxLength={256} value={model} onChange={(e) => setModel(e.target.value)} placeholder={m.machineDefault} />}</Field>
        <Field label={m.effort}>{(id) => <input id={id} className="input" maxLength={256} value={effort} onChange={(e) => setEffort(e.target.value)} placeholder={m.machineDefault} />}</Field>
        <Field label={m.firstMessage}>{(id) => <textarea id={id} className="input" style={BOX} maxLength={32000} value={message} onChange={(e) => setMessage(e.target.value)} rows={3} />}</Field>
      </fieldset>
      {note && <p role="alert">{note}</p>}
      {machines.entries.map((e) => e.remote.view.phase === "paired" && <OperationNote key={e.id} m={m} operation={e.remote.view.operation} />)}
      <div className="chips"><button type="submit" className="btn dark" style={TAP} disabled={!offer || !title.trim() || !message.trim() || busy}>{m.start}</button><button type="button" className="btn" style={TAP} onClick={close}>{m.keep}</button></div>
    </form>
  </section>;
}
