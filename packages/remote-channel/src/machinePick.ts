// A suggestion only. Every client shows the named pick before the person presses Start.
import { covers, type Grant } from "./levels";
export interface ProjectIdentity { remote: string; first: string }

export type Preference = "prefer" | "normal" | "less" | "manual";
export interface Candidate {
  id: string;
  name: string;
  online: boolean;
  grant: Grant;
  preference: Preference;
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
/** With `needs`, only a machine that says it has that simulator's tools is eligible: one that said nothing is left out, since the
 *  suggestion would otherwise send the work to a machine that may not be able to do it. Without `needs`, tools play no part. */
export function pickMachine(machines: readonly Candidate[], project: ProjectIdentity, agent: string, needs?: SimulatorNeed): { machine: Candidate; room: number } | null {
  const eligible = machines.filter((m) => m.online && m.preference !== "manual" && covers(m.grant, { level: "work", permission: null, passkey: "session" }) && m.disk !== "critical"
    && m.projects.some((p) => p.remote === project.remote && p.first === project.first) && m.agents.some((a) => a.id === agent && a.ready)
    && (needs === undefined || m.tools?.[needs] === true)
    && [m.working, m.waiting, m.freeDisk].every((n) => Number.isSafeInteger(n) && n >= 0));
  const room = (m: Candidate) => m.atOnce - m.working - m.waiting;
  eligible.sort((a, b) => rank[a.preference] - rank[b.preference] || room(b) - room(a) || b.freeDisk - a.freeDisk || compare(a.name, b.name) || compare(a.id, b.id));
  return eligible[0] ? { machine: eligible[0], room: room(eligible[0]) } : null;
}
