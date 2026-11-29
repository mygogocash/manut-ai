// A suggestion only. The client shows it before Start and sends the chosen machine its ordinary Work request.
import { agentsAtOnce } from "../jobs/rules";
import { covers, type Grant } from "../remote/levels";
import type { ProjectIdentity } from "../remote/work";

export type Preference = "prefer" | "normal" | "less" | "manual";
export interface Candidate {
  id: string;
  name: string;
  online: boolean;
  grant: Grant;
  preference: Preference;
  memory: number | null;
  working: number;
  waiting: number;
  disk: "ok" | "low" | "critical";
  freeDisk: number;
  projects: readonly ProjectIdentity[];
  agents: readonly { id: string; ready: boolean }[];
}
const rank: Record<Preference, number> = { prefer: 0, normal: 1, less: 2, manual: 3 };
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export function pickMachine(machines: readonly Candidate[], project: ProjectIdentity, agent: string): { machine: Candidate; room: number } | null {
  const eligible = machines.filter((m) => m.online && m.preference !== "manual" && covers(m.grant, { level: "work", permission: null, passkey: "session" }) && m.disk !== "critical"
    && m.projects.some((p) => p.remote === project.remote && p.first === project.first) && m.agents.some((a) => a.id === agent && a.ready)
    && [m.working, m.waiting, m.freeDisk].every((n) => Number.isSafeInteger(n) && n >= 0));
  const room = (m: Candidate) => agentsAtOnce(m.memory) - m.working - m.waiting;
  eligible.sort((a, b) => rank[a.preference] - rank[b.preference] || room(b) - room(a) || b.freeDisk - a.freeDisk || compare(a.name, b.name) || compare(a.id, b.id));
  return eligible[0] ? { machine: eligible[0], room: room(eligible[0]) } : null;
}
