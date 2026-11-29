// Adapt the desktop's memory reading to the picker shared with the browser. The shared rule works on a count of agents
// at once, so the desktop turns each candidate's memory into that count here and hands back the candidate it was given,
// not the copy with the extra field, so a caller compares what it passed in.
import { agentsAtOnce } from "../jobs/rules";
import { pickMachine as pick, type Candidate as SharedCandidate, type ProjectIdentity } from "@manut/remote-channel";
export type { Preference } from "@manut/remote-channel";
export interface Candidate extends Omit<SharedCandidate, "atOnce"> { memory: number | null }
export function pickMachine(machines: readonly Candidate[], project: ProjectIdentity, agent: string): { machine: Candidate; room: number } | null {
  const adapted = machines.map((machine) => ({ machine, shared: { ...machine, atOnce: agentsAtOnce(machine.memory) } }));
  const result = pick(adapted.map((a) => a.shared), project, agent);
  // The shared rule returns one of the objects it was given, so identity finds the candidate it chose.
  const chosen = result && adapted.find((a) => a.shared === result.machine);
  return result && chosen ? { machine: chosen.machine, room: result.room } : null;
}
