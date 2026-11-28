import type { nextstep as en } from "../en/nextstep";

export const nextstep: Record<keyof typeof en, string> = {
  // the empty Code page's box (item 167g, Paradev's "What should we build next?"): English first, copied into ja, ko and zh
  "nextstep.title": "What should Kit build?",
  "nextstep.text": "Say what to build, fix or explain. Kit starts a lane for it, on a branch and in a folder of its own, and nothing goes live until you approve.",
  "nextstep.kit": "Kit",
  "nextstep.suggest": "Suggestions",
  "nextstep.s.explain": "Explain how this project works",
  "nextstep.s.explainAsk": "Explain how this project works: its main parts, where it starts, how to run it on this computer, and what I should read first. Change no file.",
  "nextstep.s.bug": "Find and fix a small bug",
  "nextstep.s.bugAsk": "Find a small, low-risk bug in this project and fix it. Keep the change small, say what the bug was, and show how you checked the fix.",
  "nextstep.s.tests": "Add tests where they are missing",
  "nextstep.s.testsAsk": "Find the riskiest code in this project that has no tests, write focused tests for it the way the project already tests, and run them. Say what you covered and why.",
  "nextstep.agent": "Agent",
  "nextstep.agentTip": "{agent} works in the lane. Choose another; nothing starts until you send.",
  "nextstep.branch": "From {branch}",
  "nextstep.branchTip": "A lane starts from {branch}, on a branch and in a folder of its own. Your folder stays on {branch}.",
  "nextstep.branchRemote": "With Start from the remote on, it starts from the remote's {branch} when it can.",
  "nextstep.noBranch": "No branch",
  "nextstep.noBranchTip": "This folder is not a git repository, so Kit works in the folder itself, with no branch of its own.",
  "nextstep.modeFoot": "A new lane always starts in {agent}'s Ask mode. You can change it in the lane's chat.",
  "nextstep.levelFoot": "{agent} asks before it acts, as every lane does, and Kit's level reads each ask first.",
  // what opens in a new lane's draft, each with its key
  "nextstep.opens": "What opens in this lane",
  "nextstep.open.terminal": "Open a terminal",
  "nextstep.open.details": "Open Details",
  "nextstep.open.search": "Open the command palette",
};
