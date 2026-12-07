// Machine management keeps its reads in memory and offers only requests that this machine advertises for this device.
import { useEffect, useId, useState } from "react";
import { ROLE_PROJECTS_MAX, roleView, updatePlan, type MachineInfo, type MachineRoleStatus, type Machines, type MacRemote, type RoleView } from "@manut/machine-client";
import { within, type Grant, type Preference } from "@manut/remote-channel";
import type { MacStrings } from "../strings/mac";
import { OperationNote } from "./MachineWork";
import { OWNER_TAP as TAP } from "@manut/ui-kit";
type Key = keyof MacStrings["management"];
function words(m: MacStrings) { return (key: Key, slots: Record<string, string | number> = {}) => m.management[key].replace(/\{(\w+)\}/g, (all, slot: string) => String(slots[slot] ?? all)); }


const GRANTS: { grant: Grant; key: Key }[] = [
  { grant: { level: "watch", terminal: false, manage: false }, key: "machines.manage.watch" },
  { grant: { level: "answer", terminal: false, manage: false }, key: "machines.manage.answer" },
  { grant: { level: "work", terminal: false, manage: false }, key: "machines.manage.work" },
  { grant: { level: "work", terminal: false, manage: true }, key: "machines.manage.manage" },
  { grant: { level: "work", terminal: true, manage: false }, key: "machines.manage.terminal" },
  { grant: { level: "work", terminal: true, manage: true }, key: "machines.manage.both" },
];
const PREFERENCES: { value: Preference; key: Key }[] = [
  { value: "prefer", key: "machines.manage.prefer" }, { value: "normal", key: "machines.manage.normal" },
  { value: "less", key: "machines.manage.less" }, { value: "manual", key: "machines.manage.manual" },
];
const same = (a: Grant, b: Grant) => a.level === b.level && a.terminal === b.terminal && a.manage === b.manage;


export function MachineTelemetry({ m, info, lastSeen, live, road = null }: { m: MacStrings; info: MachineInfo; lastSeen: number | null; live: boolean; road?: "relay" | "tailnet" | null }) {
  const t = words(m), unknown = () => t("machines.manage.unknown");
  const s = info.status;
  const on = (v: boolean | undefined) => v === undefined ? unknown() : t(v ? "machines.manage.on" : "machines.manage.off");
  return <div className="box machine-telemetry" data-testid="machine-telemetry">
    {!live && <p>{lastSeen === null ? t("machines.manage.neverSeen") : t("machines.manage.lastSeen", { at: new Date(lastSeen).toLocaleString() })}</p>}
    <p>{t("machines.manage.road", { road: live && road ? t(`machines.manage.${road}`) : unknown() })}</p>
    <p>{t("machines.manage.version", { version: s.version ?? unknown(), newest: s.update?.newest ?? unknown() })}</p>
    <p>{t("machines.manage.room", { working: s.working, cap: s.atOnce, waiting: s.waiting, asks: s.asks ?? unknown() })}</p>
    <p>{t("machines.manage.disk", { level: t(`machines.manage.disk.${s.disk.level}`), free: (s.disk.free / 1e9).toFixed(1) })}</p>
    <p>{t("machines.manage.awake", { state: on(s.keepAwake) })}</p>
    <p>{t("machines.manage.tailscale", { state: s.tailscale ? t(`machines.manage.tailscale.${s.tailscale}`) : unknown() })}</p>
    <p>{t("machines.manage.roads", { roads: s.roads ? [s.roads.relay ? t("machines.manage.relay") : "", s.roads.tailnet ? t("machines.manage.tailnet") : ""].filter(Boolean).join(", ") || t("machines.manage.none") : unknown() })}</p>
    <p>{t("machines.manage.agents", { agents: s.agents.map((a) => t("machines.manage.agent", { name: a.name, installed: on(a.installed), enabled: on(a.enabled), signedIn: on(a.signedIn) })).join("; ") || t("machines.manage.none") })}</p>
    {!live && <p>{t("machines.manage.signOut", { agents: s.agents.filter((a) => a.signedIn ?? a.ready).map((a) => a.name).join(", ") || t("machines.manage.none") })}</p>}
    {s.update && <p role="status">{t("machines.manage.updateState", { state: t(`machines.manage.update.${s.update.state}`) })}{s.update.reason ? `: ${t(`machines.manage.reason.${["check_failed", "install_failed", "expired", "level", "not_taken"].includes(s.update.reason) ? s.update.reason as "check_failed" | "install_failed" | "expired" | "level" | "not_taken" : "unknown"}`)}` : ""}</p>}
  </div>;
}

function LevelPicker({ m, ceiling, value, onChange, label, disabled }: { m: MacStrings; ceiling: Grant; value: Grant; onChange(grant: Grant): void; label: string; disabled: boolean }) {
  const id = useId(), t = words(m);
  return <div><label htmlFor={id}>{label}</label><select id={id} className="input" disabled={disabled} value={GRANTS.findIndex((v) => same(v.grant, value))} onChange={(e) => { const picked = GRANTS[Number(e.target.value)]; if (picked && within(picked.grant, ceiling)) onChange(picked.grant); }}>
    {GRANTS.map((v, i) => within(v.grant, ceiling) && <option key={i} value={i}>{t(v.key)}</option>)}
  </select></div>;
}

/** What the machine is kept for, changed from afar (item 278g; docs/multi-machine.md, part 14, the owner's yes to question 10), as the desktop's
 *  Management offers it. Only to a connection the machine lets send `set_role` (Work and Manage). The browser's passkey prompt names nothing, so
 *  the new role is said on the page beside the button; the machine asks for the passkey every time and binds its challenge to exactly this role. */
function RoleSection({ m, remote, locked }: { m: MacStrings; remote: MacRemote; locked: boolean }) {
  const t = words(m);
  const view = remote.view;
  const machine = view.phase === "paired" ? view.machine : null;
  const projects = view.phase === "paired" ? view.projects : [];
  const now: MachineRoleStatus = machine?.status.role ?? { kind: "any" };
  const [wanted, setWanted] = useState<MachineRoleStatus>(now);
  const [result, setResult] = useState<"done" | "failed" | null>(null);
  const groupId = useId();
  if (!machine) return null;
  const say = (role: RoleView) => role.kind !== "projects" ? t(`machines.manage.role.say.${role.kind}`)
    : role.names.length ? t("machines.manage.role.say.projects", { names: role.names.join(", ") }) : t("machines.manage.role.say.none");
  const ticked = wanted.kind === "projects" ? wanted.projects.filter((id) => projects.some((p) => p.id === id)) : [];
  const next: MachineRoleStatus = wanted.kind === "projects" ? { kind: "projects", projects: ticked } : { kind: wanted.kind };
  const unchanged = JSON.stringify(roleView(next, projects)) === JSON.stringify(roleView(now, projects));
  const pick = (kind: MachineRoleStatus["kind"]) => { setResult(null); setWanted(kind === "projects" ? { kind, projects: now.kind === "projects" ? now.projects : [] } : { kind }); };
  const tick = (id: string, on: boolean) => { setResult(null); setWanted({ kind: "projects", projects: on ? [...ticked.filter((p) => p !== id), id].slice(0, ROLE_PROJECTS_MAX) : ticked.filter((p) => p !== id) }); };
  const apply = async () => { const answer = await remote.setRole(next); setResult(answer?.t === "done" ? "done" : "failed"); };
  return <fieldset data-testid="machine-role" aria-labelledby={groupId}>
    <legend id={groupId}>{t("machines.manage.role")}</legend>
    <p>{t("machines.manage.role.now", { role: say(roleView(now, projects)) })}</p>
    {(["any", "projects", "named"] as const).map((kind) => <label key={kind} style={TAP}><input type="radio" name={groupId} data-testid={`machine-role-${kind}`} checked={wanted.kind === kind} disabled={locked} onChange={() => pick(kind)} />{t(`machines.manage.role.${kind}`)}</label>)}
    {wanted.kind === "projects" && <ul>{projects.map((p) => <li key={p.id}><label style={TAP}><input type="checkbox" data-testid={`machine-role-project-${p.id}`} checked={ticked.includes(p.id)} disabled={locked || !ticked.includes(p.id) && ticked.length >= ROLE_PROJECTS_MAX} onChange={(e) => tick(p.id, e.target.checked)} />{p.name}</label></li>)}</ul>}
    {wanted.kind === "projects" && ticked.length >= ROLE_PROJECTS_MAX && <p>{t("machines.manage.role.max", { n: ROLE_PROJECTS_MAX })}</p>}
    {!unchanged && <p data-testid="machine-role-next">{t("machines.manage.role.next", { role: say(roleView(next, projects)) })}</p>}
    <button className="btn" style={TAP} type="button" data-testid="machine-role-apply" disabled={locked || unchanged} onClick={() => void apply()}>{t("machines.manage.role.apply")}</button>
    {result && <p role="status">{t(result === "done" ? "machines.manage.role.done" : "machines.manage.failed")}</p>}
  </fieldset>;
}

interface Connection { id: string; name: string; grant: Grant; lastSeen: number }
function ConnectionRow({ m, connection, remote, ceiling, locked, refresh }: { m: MacStrings; connection: Connection; remote: MacRemote; ceiling: Grant; locked: boolean; refresh(): Promise<void> }) {
  const [wanted, setWanted] = useState(connection.grant);
  const t = words(m), unknown = () => t("machines.manage.unknown");
  return <li><strong>{connection.name}</strong><p>{GRANTS.find((g) => same(g.grant, connection.grant)) ? t(GRANTS.find((g) => same(g.grant, connection.grant))!.key) : unknown()}</p>
    <p>{t("machines.manage.lastSeen", { at: new Date(connection.lastSeen).toLocaleString() })}</p>
    {remote.may("set_level") && <><LevelPicker m={m} ceiling={ceiling} value={wanted} onChange={setWanted} label={t("machines.manage.level")} disabled={locked} /><button className="btn" style={TAP} type="button" disabled={locked || !within(wanted, ceiling)} onClick={() => void remote.setLevel(connection.id, wanted).then(refresh)}>{t("machines.manage.apply")}</button></>}
    {remote.may("revoke") && <button className="btn" style={TAP} type="button" disabled={locked} onClick={() => void remote.revoke(connection.id).then(refresh)}>{m.revoke}</button>}
  </li>;
}

export function MachineManagement({ m, remote, machines, id }: { m: MacStrings; remote: MacRemote; machines: Machines; id: string }) {
  const t = words(m);
  const [details, setDetails] = useState<{ report: string; connections: Connection[]; binding: string } | null>(null);
  const [pairing, setPairing] = useState<{ phase: string; link?: string } | null>(null);
  const [digits, setDigits] = useState("");
  const [wanted, setWanted] = useState<Grant>({ level: "answer", terminal: false, manage: false });
  const [narrow, setNarrow] = useState<Grant>({ level: "watch", terminal: false, manage: false });
  const [failed, setFailed] = useState(false);
  const digitId = useId(), prefId = useId();
  const view = remote.view;
  const statusPairing = view.phase === "paired" ? view.machine?.status.pairing : undefined;
  const binding = view.phase === "paired" ? view.machine?.binding : undefined;
  const canManage = remote.may("report") || remote.may("pair_allow");
  useEffect(() => { setDetails(null); setPairing(null); setDigits(""); }, [binding, canManage]);
  useEffect(() => { if (statusPairing) setPairing((current) => current ? statusPairing : null); }, [statusPairing]);
  if (view.phase !== "paired" || !view.machine) return null;
  const grant = view.machine.grant, locked = view.operation.busy || !!view.operation.confirm;
  const read = async () => {
    const answer = await remote.details();
    if (answer?.t === "report" && typeof answer.report === "string" && Array.isArray(answer.connections) && remote.may("report")) setDetails({ report: answer.report, connections: answer.connections as unknown as Connection[], binding: view.machine!.binding });
    else setFailed(true);
  };
  const pair = async () => {
    const answer = await remote.pairCode();
    if (answer?.t === "pair_code" && answer.pairing && typeof answer.pairing === "object" && remote.may("pair_code")) setPairing(answer.pairing as { phase: string; link?: string });
    else setFailed(true);
  };
  const currentPairing = pairing;
  return <div className="box machine-telemetry" data-testid="machine-management">
    <p>{t("machines.manage.currentLevel", { level: t(GRANTS.find((g) => same(g.grant, grant))!.key) })}</p>
    <label htmlFor={prefId}>{t("machines.manage.preference")}</label><select id={prefId} className="input" value={machines.preference(id)} onChange={(e) => machines.setPreference(id, e.target.value as Preference)}>{PREFERENCES.map((p) => <option key={p.value} value={p.value}>{t(p.key)}</option>)}</select>
    {remote.may("set_level", {}, true) && <form onSubmit={(e) => { e.preventDefault(); if (within(narrow, grant)) void remote.setLevel(remote.deviceId!, narrow); }}>
      <LevelPicker m={m} ceiling={grant} value={narrow} onChange={setNarrow} label={t("machines.manage.narrow")} disabled={locked} />
      <button className="btn" style={TAP} type="submit" disabled={locked || !within(narrow, grant) || same(narrow, grant)}>{t("machines.manage.apply")}</button>
    </form>}
    {remote.may("set_role") && <RoleSection m={m} remote={remote} locked={locked} />}
    <div className="chips">
      {remote.may("report") && <button type="button" className="btn" style={TAP} disabled={locked} data-testid="machine-manage-details" onClick={() => void read()}>{t("machines.manage.details")}</button>}
      {remote.may("pair_code") && <button type="button" className="btn" style={TAP} disabled={locked} data-testid="machine-manage-pair" onClick={() => void pair()}>{t("machines.manage.pair")}</button>}
    </div>
    {details && details.binding === binding && remote.may("report") && <section><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{details.report}</pre><h3>{t("machines.manage.connections")}</h3><ul>{details.connections.map((c) => <ConnectionRow m={m} key={c.id} connection={c} remote={remote} ceiling={grant} locked={locked} refresh={read} />)}</ul></section>}
    {currentPairing && remote.may("pair_allow") && <form data-testid="machine-pair-form" onSubmit={async (e) => { e.preventDefault(); if (!/^\d{4}$/.test(digits) || !within(wanted, grant)) return; const answer = await remote.pairAllow(digits, wanted); setDigits(""); setFailed(answer?.t !== "done"); }}>
      <p>{t("machines.manage.pairHelp")}</p><p role="status">{t("machines.manage.pairState", { state: ["idle", "showing", "checking", "code", "finishing", "paired", "failed"].includes(currentPairing.phase) ? t(`machines.manage.pair.${currentPairing.phase}` as Key) : t("machines.manage.unknown") })}</p>{currentPairing.phase === "showing" && currentPairing.link && <p style={{ overflowWrap: "anywhere" }}>{currentPairing.link}</p>}
      <label htmlFor={digitId}>{t("machines.manage.digits")}</label><input data-testid="machine-pair-digits" id={digitId} className="input" inputMode="numeric" autoComplete="off" maxLength={4} value={digits} onChange={(e) => setDigits(e.target.value)} disabled={locked} />
      <LevelPicker m={m} ceiling={grant} value={wanted} onChange={setWanted} label={t("machines.manage.level")} disabled={locked} /><button type="submit" className="btn" style={TAP} disabled={locked || !/^\d{4}$/.test(digits) || !within(wanted, grant)}>{t("machines.manage.allow")}</button>
    </form>}
    {failed && <p role="alert">{t("machines.manage.failed")}</p>}
  </div>;
}

export function UpdateAll({ m, machines }: { m: MacStrings; machines: Machines }) {
  const t = words(m), unknown = () => t("machines.manage.unknown");
  const [plan, setPlan] = useState<ReturnType<typeof updatePlan> | null>(null), [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<string, boolean>>({});
  const send = async (now: boolean) => {
    if (!plan || busy) return;
    setBusy(true);
    for (const row of plan) {
      if (row.skip) continue;
      const remote = machines.entries.find((e) => e.id === row.id)?.remote;
      const current = updatePlan(machines).find((r) => r.id === row.id);
      if (!remote || !current || current.skip || current.current !== row.current || current.newest !== row.newest) { setResults((r) => ({ ...r, [row.id]: false })); continue; }
      const answer = await remote.update(now, now ? row.turns.map((turn) => turn.id) : []);
      setResults((r) => ({ ...r, [row.id]: answer?.t === "done" }));
    }
    setBusy(false);
  };
  // Built as the Pair a machine row above it is: the button in a wrapping chips row, never alone in a bordered box.
  return <div className="machines-update" data-testid="machines-update-all">
    <div className="chips"><button className="btn" style={TAP} type="button" disabled={busy} data-testid="machines-update-open" onClick={() => { setPlan(updatePlan(machines)); setResults({}); }}>{t("machines.manage.updateAll")}</button></div>
    {plan && <section className="box machine-telemetry" aria-label={t("machines.manage.updateAll")}><p>{t("machines.manage.updateBody")}</p><ul>{plan.map((row) => <li key={row.id}>
      <p>{t("machines.manage.updateRow", { name: row.name || m.machine, current: row.current ?? unknown(), newest: row.newest ?? unknown(), working: row.working, result: row.skip ? t(`machines.manage.skip.${row.skip}`) : t("machines.manage.restart") })}</p>
      {!row.skip && <p>{t("machines.manage.turns", { turns: row.turns.map((turn) => turn.title).join(", ") || t("machines.manage.none") })}</p>}
      {row.id in results && <p role="status">{t(results[row.id] ? "machines.manage.updateAsked" : "machines.manage.failed")}</p>}
    </li>)}</ul><div className="chips">
      <button className="btn dark" style={TAP} type="button" disabled={busy || !plan.some((r) => !r.skip)} data-testid="machines-update-idle" onClick={() => void send(false)}>{t("machines.manage.whenIdle")}</button>
      <button className="btn" style={TAP} type="button" disabled={busy || !plan.some((r) => !r.skip)} data-testid="machines-update-now" onClick={() => void send(true)}>{t("machines.manage.now")}</button>
      <button className="btn" style={TAP} type="button" disabled={busy} onClick={() => setPlan(null)}>{m.keep}</button>
    </div></section>}
    {machines.entries.map((e) => e.remote.view.phase === "paired" && e.remote.view.operation.confirm && <OperationNote key={e.id} m={m} operation={e.remote.view.operation} />)}
  </div>;
}
