import { useEffect, useState, type FormEvent } from "react";
import { OWNER_TAP as TAP } from "../../ui/owner";
import type { MacStrings } from "../strings";
import type { Machines } from "./machines";
import { MacRemote, type Operation } from "./remote";
import { projectChoices, startShown, threadOffer } from "./threads";

export function OperationNote({ m, operation }: { m: MacStrings; operation: Operation }) {
  return <>{operation.note && <p role="status">{operation.note === "done" ? m.actionDone : operation.note === "no_answer" ? m.actionUnknown : m.notes[operation.note]}</p>}
    {operation.confirm && <button className="btn" style={TAP} type="button" onClick={operation.confirm}>{m.confirm}</button>}</>;
}
export function MachineActions({ m, remote }: { m: MacStrings; remote: MacRemote }) {
  const [revoke, setRevoke] = useState(false), [device, setDevice] = useState("");
  const view = remote.view;
  if (view.phase !== "paired") return null;
  return <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
    {remote.may("revoke") && <button className="btn" style={TAP} type="button" onClick={() => setRevoke(!revoke)}>{m.revoke}</button>}
    {revoke && <form onSubmit={(e) => { e.preventDefault(); void remote.revoke(device.trim() || remote.deviceId!); }} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <label>{m.revokeDevice}<input className="input" value={device} disabled={view.operation.busy || !!view.operation.confirm} onChange={(e) => setDevice(e.target.value)} autoComplete="off" spellCheck={false} /></label>
      <p className="hint">{m.revokeBody}</p>
      <button className="btn" style={TAP} disabled={view.operation.busy || !!view.operation.confirm || !remote.may("revoke")} type="submit">{m.revokeConfirm}</button>
    </form>}
  </section>;
}
export function SendMessage({ m, remote }: { m: MacStrings; remote: MacRemote }) {
  const [text, setText] = useState("");
  if (!remote.may("send")) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const result = await remote.sendMessage(text);
    if (result?.t === "done") setText("");
  };
  const view = remote.view;
  return <form onSubmit={(e) => void submit(e)} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
    <label>{m.messageLabel}<textarea className="input" value={text} disabled={view.phase !== "paired" || view.operation.busy || !!view.operation.confirm} onChange={(e) => setText(e.target.value)} maxLength={32000} rows={3} /></label>
    <button type="submit" className="btn dark" style={TAP} disabled={!text.trim() || view.phase !== "paired" || view.operation.busy || !!view.operation.confirm}>{m.sendMessage}</button>
  </form>;
}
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
export function NewThread({ m, machines, close }: { m: MacStrings; machines: Machines; close: () => void }) {
  useEffect(() => {
    for (const e of machines.entries) void e.remote.refreshProjects();
    return () => { for (const e of machines.entries) e.remote.clearOperation(); };
  }, [machines]);
  const choices = projectChoices(machines);
  const [key, setKey] = useState<string | null>(choices[0]?.key ?? null), [agent, setAgent] = useState(""), [target, setTarget] = useState("freest");
  const [title, setTitle] = useState(""), [message, setMessage] = useState(""), [model, setModel] = useState(""), [effort, setEffort] = useState("");
  const [busy, setBusy] = useState(false), [note, setNote] = useState<string | null>(null);
  const firstKey = choices[0]?.key;
  useEffect(() => { if (key === null && firstKey) setKey(firstKey); }, [key, firstKey]);
  const choice = key === null ? choices[0] : choices.find((c) => c.key === key);
  const [pendingChip, setPendingChip] = useState("");
  const agents = new Map(machines.entries.flatMap((e) => e.remote.view.phase === "paired" ? e.remote.view.machine?.status.agents.filter((a) => a.ready).map((a) => [a.id, a.name] as const) ?? [] : []));
  const offer = threadOffer(machines, choice, agent, target);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!offer || !title.trim() || !message.trim() || busy) return;
    setBusy(true); setNote(null);
    setPendingChip(`${target === "freest" ? m.freestNamed(offer.name) : offer.name}${offer.room <= 0 ? ` ${m.noRoom}` : ""}`);
    const result = await startShown(machines, offer, choice, agent, target, { title, message, ...(model.trim() ? { model: model.trim() } : {}), ...(effort.trim() ? { effort: effort.trim() } : {}) });
    setBusy(false);
    if (result === "done") close(); else setNote(result === "changed" ? m.pickChanged : m.startFailed);
  };
  return <section className="box" style={{ padding: 14 }} aria-label={m.newThread}>
    <h2>{m.newThread}</h2><form onSubmit={(e) => void submit(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      <label>{m.project}<select className="input" value={choice?.key ?? ""} onChange={(e) => setKey(e.target.value)}><option value="">{m.chooseProject}</option>{choices.map((c) => <option key={c.key} value={c.key}>{c.project.name}</option>)}</select></label>
      <label>{m.agent}<select className="input" value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">{m.chooseAgent}</option>{[...agents].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>{m.machine}<select className="input" value={target} onChange={(e) => setTarget(e.target.value)}><option value="freest">{m.freest}</option>{machines.entries.map((e, i) => <option key={e.id} value={e.id}>{e.remote.view.phase === "paired" ? e.remote.view.machine?.status.name ?? m.machineNumber(i + 1) : m.machineNumber(i + 1)}</option>)}</select></label>
      <p role="status" className="tag" data-testid="machine-chip">{busy ? pendingChip : `${offer ? target === "freest" ? m.freestNamed(offer.name) : offer.name : m.noMachine}${offer && offer.room <= 0 ? ` ${m.noRoom}` : ""}`}</p>
      <label>{m.threadTitle}<input className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>{m.model}<input className="input" maxLength={256} value={model} onChange={(e) => setModel(e.target.value)} placeholder={m.machineDefault} /></label>
      <label>{m.effort}<input className="input" maxLength={256} value={effort} onChange={(e) => setEffort(e.target.value)} placeholder={m.machineDefault} /></label>
      <label>{m.firstMessage}<textarea className="input" maxLength={32000} value={message} onChange={(e) => setMessage(e.target.value)} rows={3} /></label>
      </fieldset>
      {note && <p role="alert">{note}</p>}
      {machines.entries.map((e) => e.remote.view.phase === "paired" && <OperationNote key={e.id} m={m} operation={e.remote.view.operation} />)}
      <div className="chips"><button type="submit" className="btn dark" style={TAP} disabled={!offer || !title.trim() || !message.trim() || busy}>{m.start}</button><button type="button" className="btn" style={TAP} onClick={close}>{m.keep}</button></div>
    </form>
  </section>;
}
