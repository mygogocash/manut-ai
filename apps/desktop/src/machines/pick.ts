// Adapt the desktop's memory reading to the picker shared with the browser.
import { agentsAtOnce } from "../jobs/rules";
import { pickMachine as pick, type Candidate as SharedCandidate, type ProjectIdentity } from "@manut/remote-channel";
export type { Preference } from "@manut/remote-channel";
export interface Candidate extends Omit<SharedCandidate, "atOnce"> { memory: number | null }
export function pickMachine(machines: readonly Candidate[], project: ProjectIdentity, agent: string): { machine: Candidate; room: number } | null {
  const result = pick(machines.map((m) => ({ ...m, atOnce: agentsAtOnce(m.memory) })), project, agent);
  return result ? { machine: result.machine as Candidate & SharedCandidate, room: result.room } : null;
}
