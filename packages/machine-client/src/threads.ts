// The rendered offer is a receipt: Start rechecks it and refuses a different machine instead of silently rerouting.
import { pickMachine, type Candidate } from "@manut/remote-channel";
import type { Machines } from "./machines";
import type { MachineProject, WorkStart } from "./work";

/// `machine` is the name of the machine that offered it, so two projects with no identity, one on each machine, can be told apart.
export interface ProjectChoice { key: string; host: string; project: MachineProject; machine: string | null }
export interface ThreadOffer { host: string; project: string; name: string; room: number }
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
export function threadOffer(machines: Machines, choice: ProjectChoice | undefined, agent: string, target: string): ThreadOffer | null {
  if (!choice) return null;
  const eligible: { candidate: Candidate; project: MachineProject }[] = [];
  for (const e of machines.entries) {
    const v = e.remote.view;
    if (v.phase !== "paired" || !v.machine || !e.remote.may("start") || v.machine.status.disk.level === "critical") continue;
    const project = v.projects.find((p) => choice.project.identity ? p.identity?.remote === choice.project.identity.remote && p.identity.first === choice.project.identity.first : e.id === choice.host && p.id === choice.project.id);
    if (!project) continue;
    const s = v.machine.status;
    const identity = choice.project.identity ?? { remote: `local:${e.id}`, first: project.id };
    eligible.push({ project, candidate: { id: e.id, name: s.name, online: true, grant: v.machine.grant, preference: target === "freest" ? machines.preference(e.id) : "normal", atOnce: s.atOnce,
      working: s.working, waiting: s.waiting, disk: s.disk.level, freeDisk: s.disk.free, projects: [identity], agents: s.agents } });
  }
  const identity = choice.project.identity ?? (eligible[0] ? { remote: `local:${eligible[0].candidate.id}`, first: choice.project.id } : null);
  if (!identity) return null;
  const pool = target === "freest" ? eligible : eligible.filter((e) => e.candidate.id === target);
  const picked = pickMachine(pool.map((e) => e.candidate), identity, agent);
  const project = eligible.find((e) => e.candidate.id === picked?.machine.id)?.project;
  return picked && project ? { host: picked.machine.id, project: project.id, name: picked.machine.name, room: picked.room } : null;
}
export async function startShown(machines: Machines, shown: ThreadOffer, choice: ProjectChoice | undefined, agent: string, target: string, request: Omit<WorkStart, "project" | "agent">): Promise<"changed" | "done" | "failed"> {
  const current = threadOffer(machines, choice, agent, target);
  if (!current || current.host !== shown.host || current.project !== shown.project) return "changed";
  const remote = machines.entries.find((e) => e.id === shown.host)?.remote;
  if (!remote) return "changed";
  const result = await remote.startThread({ project: shown.project, agent, ...request });
  if (result?.t !== "done" || typeof result.chat !== "string") return "failed";
  machines.select(shown.host);
  await remote.openChat(result.chat);
  return "done";
}
