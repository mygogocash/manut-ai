import type { wfstep as en } from "../en/wfstep";

export const wfstep: Record<keyof typeof en, string> = {
  // item 273: steps that ask, wait or choose, and a workflow's own level
  "wfstep.ask": "Ask you: {text}",
  "wfstep.wait.one": "Wait 1 minute.",
  "wfstep.wait.many": "Wait {n} minutes.",
  "wfstep.if": "If the agent's last answer says \"{has}\", go to {yes}; otherwise go to {no}.",
  "wfstep.to.step": "step {n}",
  "wfstep.to.end": "the end",
  "wfstep.level": "How much Kit does alone",
  "wfstep.level.note": "never more than this project's own dial, and with no kept rule",
  "wfstep.live.ask": "Step {step} of {steps} asks you: {text}",
  "wfstep.live.wait": "Waiting until {at}, at step {step} of {steps}",
  "wfstep.go": "Go on",
  "wfstep.end": "End the run",
  "wfstep.lane.ask": "The workflow waits for you at step {step}: {text} Press Go on or End the run on its card in Settings › Workflows.",
  "wfstep.careful.level": "A workflow's file may name a higher level for its lane, up to Edits and safe commands; the lane then uses the lower of that and the project's own dial, with no kept rule.",
  "wfstep.lane.level": "This lane runs the workflow \"{name}\". Its file names how much Kit does alone here, never more than this project's own dial, and no kept rule applies.",
};
