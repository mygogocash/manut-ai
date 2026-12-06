// The rendered offer is a receipt: Start rechecks it and refuses a different machine instead of silently rerouting.
import { leftOutByRole, pickMachine, type Candidate, type CandidateRole, type ProjectIdentity } from "@manut/remote-channel";
import type { MachineEntry, Machines } from "./machines";
import type { MachineProject, MachineRoleStatus, WorkStart } from "./work";

/// `machine` is the name of the machine that offered it, so two projects with no identity, one on each machine, can be told apart.
export interface ProjectChoice { key: string; host: string; project: MachineProject; machine: string | null }
/// `kept` is set when the pick is a machine kept for this project (docs/multi-machine.md, part 14), which a Freest pick puts first: the chip says why.
export interface ThreadOffer { host: string; project: string; name: string; room: number; kept?: true }
export function projectChoices(machines: Machines): ProjectChoice[] {
  const seen = new Set<string>(), choices: ProjectChoice[] = [];
  for (const entry of machines.entries) {
    const view = entry.remote.view;
    if (view.phase !== "paired" || !entry.remote.may("start")) continue;
    for (const project of view.projects) {
      const key = project.identity ? JSON.stringify(project.identity) : JSON.stringify([entry.id, project.id]);
      if (!seen.has(key)) { choices.push({ key, host: entry.id, project, machine: view.machine?.status.name ?? null }); seen.add(key); }
    }
  }
  return choices;
}
/// Whether `p` is the project the person chose on machine `e`: the same remote and first commit, or for a project with none the very one on its own machine.
const isChosen = (e: MachineEntry, choice: ProjectChoice) => (p: MachineProject) => choice.project.identity
  ? p.identity?.remote === choice.project.identity.remote && p.identity.first === choice.project.identity.first : e.id === choice.host && p.id === choice.project.id;

/// The machines that may take a start from this connection and hold the chosen project, as the candidates a pick ranks, each with the project as that machine
/// lists it. `target` is "freest" or the id of the machine the person named; the pool of a named pick is that machine alone.
function poolOf(machines: Machines, choice: ProjectChoice, target: string): { pool: { candidate: Candidate; project: MachineProject }[]; identity: ProjectIdentity | null } {
  const eligible: { candidate: Candidate; project: MachineProject }[] = [];
  for (const e of machines.entries) {
    const v = e.remote.view;
    if (v.phase !== "paired" || !v.machine || !e.remote.may("start") || v.machine.status.disk.level === "critical") continue;
    const s = v.machine.status;
    const matching = v.projects.filter(isChosen(e, choice));
    // A role names a project by the id the machine lists it with, and a start names that same id, so a project the machine lists twice (two folders of one
    // repository) is offered as the folder its role names, which is the one the machine will take.
    const kept = s.role?.kind === "projects" ? new Set(s.role.projects) : null;
    const project = (kept ? matching.find((p) => kept.has(p.id)) : undefined) ?? matching[0];
    if (!project) continue;
    const identity = choice.project.identity ?? { remote: `local:${e.id}`, first: project.id };
    // What the machine is kept for, in the pick's terms. For these projects only it names the chosen project or nothing, never the others, which a pick has
    // no use for. A machine kept for picking by name is one only to a Freest pick: naming it is what it is kept for, as naming a Manual only machine is.
    const role: CandidateRole = kept ? { kind: "projects", projects: kept.has(project.id) ? [identity] : [] }
      : s.role?.kind === "named" && target === "freest" ? { kind: "named" } : { kind: "any" };
    eligible.push({ project, candidate: { id: e.id, name: s.name, online: true, grant: v.machine.grant, preference: target === "freest" ? machines.preference(e.id) : "normal", role, atOnce: s.atOnce,
      working: s.working, waiting: s.waiting, disk: s.disk.level, freeDisk: s.disk.free, projects: [identity], agents: s.agents } });
  }
  const identity = choice.project.identity ?? (eligible[0] ? { remote: `local:${eligible[0].candidate.id}`, first: choice.project.id } : null);
  return { pool: target === "freest" ? eligible : eligible.filter((e) => e.candidate.id === target), identity };
}
export function threadOffer(machines: Machines, choice: ProjectChoice | undefined, agent: string, target: string): ThreadOffer | null {
  if (!choice) return null;
  const { pool, identity } = poolOf(machines, choice, target);
  if (!identity) return null;
  const picked = pickMachine(pool.map((e) => e.candidate), identity, agent);
  const project = pool.find((e) => e.candidate.id === picked?.machine.id)?.project;
  // Only a machine kept for this project has a role of that kind by now: a pick leaves out every other that names projects.
  return picked && project ? { host: picked.machine.id, project: project.id, name: picked.machine.name, room: picked.room, ...(picked.machine.role.kind === "projects" ? { kept: true as const } : {}) } : null;
}
/// The names of the machines that would take this thread but for what they are kept for, by name, for the chip to say when no machine fits (part 14).
export function roleLeftOut(machines: Machines, choice: ProjectChoice | undefined, agent: string, target: string): string[] {
  if (!choice) return [];
  const { pool, identity } = poolOf(machines, choice, target);
  return identity ? leftOutByRole(pool.map((e) => e.candidate), identity, agent).map((m) => m.name) : [];
}

/// What a machine is kept for, as a screen says it: for these projects only, their names as the machine lists them now.
export type RoleView = { kind: "any" } | { kind: "named" } | { kind: "projects"; names: string[] };
export function roleView(role: MachineRoleStatus | undefined, projects: readonly MachineProject[]): RoleView {
  if (!role || role.kind === "any") return { kind: "any" };
  if (role.kind === "named") return { kind: "named" };
  // An id the machine does not list says nothing, and a name that two folders share is said once.
  const names = role.projects.flatMap((id) => { const name = projects.find((p) => p.id === id)?.name; return name ? [name] : []; });
  return { kind: "projects", names: [...new Set(names)] };
}
/// One machine in New thread's list of machines: what it is kept for, and whether that leaves it unable to take the project chosen, so a screen can grey it.
export interface MachineOption { id: string; name: string | null; role: RoleView; refuses: boolean }
export function machineOptions(machines: Machines, choice: ProjectChoice | undefined): MachineOption[] {
  return machines.entries.map((e): MachineOption => {
    const v = e.remote.view;
    if (v.phase !== "paired" || !v.machine) return { id: e.id, name: null, role: { kind: "any" }, refuses: false };
    const role = v.machine.status.role;
    // Kept for other projects: it names projects, and none of them is the one chosen. With no project chosen yet there is nothing to refuse.
    const refuses = !!choice && role?.kind === "projects" && !v.projects.filter(isChosen(e, choice)).some((p) => role.projects.includes(p.id));
    return { id: e.id, name: v.machine.status.name, role: roleView(role, v.projects), refuses };
  });
}

export async function startShown(machines: Machines, shown: ThreadOffer, choice: ProjectChoice | undefined, agent: string, target: string, request: Omit<WorkStart, "project" | "agent">): Promise<"changed" | "done" | "failed" | "role"> {
  const current = threadOffer(machines, choice, agent, target);
  if (!current || current.host !== shown.host || current.project !== shown.project) return "changed";
  const remote = machines.entries.find((e) => e.id === shown.host)?.remote;
  if (!remote) return "changed";
  const result = await remote.startThread({ project: shown.project, agent, ...request });
  // The machine's role changed after the chip was drawn and it refused the start, before its lane opened (part 14). Its status is read again so that the chip
  // redraws from what it says now, and the person is told, in words of their own, that the pick has to change.
  if (result?.t === "refused" && result.reason === "role") { await remote.refreshProjects(); return "role"; }
  if (result?.t !== "done" || typeof result.chat !== "string") return "failed";
  machines.select(shown.host);
  await remote.openChat(result.chat);
  return "done";
}
