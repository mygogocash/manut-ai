// A suggestion only. Every client shows the named pick before the person presses Start.
import { covers, type Grant } from "./levels";
export interface ProjectIdentity { remote: string; first: string }

export type Preference = "prefer" | "normal" | "less" | "manual";
/** What a machine is kept for (docs/multi-machine.md, part 14, item 278f), in the terms a pick needs. The machine says it in its own project ids,
 *  and the caller turns them into the identities a pick compares, so a role reads the way the machine's projects do. */
export type CandidateRole =
  /** The default, and what a machine from before roles is. */
  | { kind: "any" }
  /** Never the Freest pick. A caller that is picking by name hands such a machine over as Anything, as it hands a Manual only one over as Normal:
   *  the person naming it is what it is kept for. */
  | { kind: "named" }
  /** New work only in these projects. An empty list takes nothing, as when every project the role named is gone from the machine. */
  | { kind: "projects"; projects: readonly ProjectIdentity[] };
export interface Candidate {
  id: string;
  name: string;
  online: boolean;
  grant: Grant;
  preference: Preference;
  role: CandidateRole;
  atOnce: number;
  working: number;
  waiting: number;
  disk: "ok" | "low" | "critical";
  freeDisk: number;
  projects: readonly ProjectIdentity[];
  agents: readonly { id: string; ready: boolean }[];
  /** Which phone simulator tools the machine says it has (its status's `tools`, item 277); absent when it did not say. */
  tools?: { ios: boolean; android: boolean };
}
/** A kind of phone simulator a request may need (item 277b). */
export type SimulatorNeed = "ios" | "android";
const rank: Record<Preference, number> = { prefer: 0, normal: 1, less: 2, manual: 3 };
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const same = (a: ProjectIdentity, b: ProjectIdentity) => a.remote === b.remote && a.first === b.first;
/** The machine is kept for this very project, which is what puts it first. */
const keptForIt = (m: Candidate, project: ProjectIdentity) => m.role.kind === "projects" && m.role.projects.some((p) => same(p, project));
/** What the role alone lets through. A kind this build does not know is left out, so a role can only narrow a pick. */
const roleTakes = (m: Candidate, project: ProjectIdentity) => m.role.kind === "any" || keptForIt(m, project);
/** Everything that makes a machine able to take the thread except what it is kept for, which `pickMachine` and `leftOutByRole` read apart.
 *  With `needs`, only a machine that says it has that simulator's tools fits: one that said nothing is left out, since the suggestion
 *  would otherwise send the work to a machine that may not be able to do it. Without `needs`, tools play no part (item 277b). */
const fits = (m: Candidate, project: ProjectIdentity, agent: string, needs?: SimulatorNeed) => m.online && m.preference !== "manual" && covers(m.grant, { level: "work", permission: null, passkey: "session" }) && m.disk !== "critical"
  && m.projects.some((p) => same(p, project)) && m.agents.some((a) => a.id === agent && a.ready)
  && (needs === undefined || m.tools?.[needs] === true)
  && [m.working, m.waiting, m.freeDisk].every((n) => Number.isSafeInteger(n) && n >= 0);
export function pickMachine(machines: readonly Candidate[], project: ProjectIdentity, agent: string, needs?: SimulatorNeed): { machine: Candidate; room: number } | null {
  const eligible = machines.filter((m) => fits(m, project, agent, needs) && roleTakes(m, project));
  const room = (m: Candidate) => m.atOnce - m.working - m.waiting;
  // What a machine says it is kept for comes before the person's preference for it: a machine kept for this project is put first.
  eligible.sort((a, b) => Number(keptForIt(b, project)) - Number(keptForIt(a, project)) || rank[a.preference] - rank[b.preference] || room(b) - room(a) || b.freeDisk - a.freeDisk || compare(a.name, b.name) || compare(a.id, b.id));
  return eligible[0] ? { machine: eligible[0], room: room(eligible[0]) } : null;
}
/** The machines that would take the thread but for what they are kept for, by name, so that the chip can name them when none fits. One that is out
 *  for another reason as well (offline, Manual only, no such project) is not here: its role is not what left it out. */
export function leftOutByRole(machines: readonly Candidate[], project: ProjectIdentity, agent: string, needs?: SimulatorNeed): Candidate[] {
  return machines.filter((m) => fits(m, project, agent, needs) &&!roleTakes(m, project)).sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id));
}
