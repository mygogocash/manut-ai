// The working controls of a SESSIONS chat, as pure helpers: the permission modes an agent offers (Claude Code's own,
// Codex's per-turn approval + sandbox presets; for a coding lane, since item 355, the two that skip every ask as well,
// which are never a default and are turned on by a card once per lane, `skipsEveryAsk`), the reasoning
// levels it reported, the commands and skills it reported for the `/` menu, and how full its context is.
//
// Events the adapters (src-tauri/src/agent_chat.rs, and the ACP adapter) send for these:
//   session.info      { mode?, effort?, approval?, sandbox? }              the mode / effort now in force, and the
//                                                                          approval policy and sandbox it reported
//                                                                          (read by ownSetting.ts, never offered)
//   session.efforts   { levels: string[] }                                 the reasoning levels it takes
//   session.commands  { commands: [{name, description, hint, kind: "command"|"skill", prefix: "/"|"$"}] }
//                     (parsed and matched in src/chat/parts/commands.ts, the composer's `/` menu)
//   session.usage     { used, max }                                        context tokens in use and the window
//   message.queued / message.taken / message.dropped { id }                a message sent while a turn ran
import type { AgentId } from "./agents";
import { t, type Key } from "../i18n";

/** One permission mode a person can pick, by agent. The values are what the shell accepts (`modes_for`). Item 355 replaced,
 *  for coding lanes only, the 25 Nov 2026 rule that no mode which skips the asks is offered: Claude Code's `auto` (it runs
 *  what it judges safe and asks for the rest) and `bypassPermissions` (nothing asks), and Codex's `full-access` (approval
 *  `never`, no sandbox). The two that skip every ask (`skipsEveryAsk`) are never a default and are confirmed once per lane.
 *  Buddy has its own list (runtime/mock/buddy.ts `BUDDY_MODES`: Ask, Plan, Auto and Bypass since item 356, without Accept edits). */
export const MODES: Partial<Record<AgentId, readonly string[]>> = {
  claude: ["default", "plan", "acceptEdits", "auto", "bypassPermissions"],
  codex: ["read-only", "ask", "auto", "full-access"],
};

/** The modes that skip every ask, by agent. Mirrors `skips_every_ask` in src-tauri/src/agent_chat/mod.rs. */
const SKIPS_EVERY_ASK: Partial<Record<AgentId, string>> = { claude: "bypassPermissions", codex: "full-access" };
/** Whether `mode` of `agent` skips every ask (Claude Code's Bypass, Codex's Full access): never a default, never kept for a new
 *  lane or a restart, turned on by a card once per lane, and marked on the lane's row, its header and its box while on. */
export const skipsEveryAsk = (agent: string, mode: string | undefined): boolean =>
  !!mode && SKIPS_EVERY_ASK[agent as AgentId] === mode;

const MODE_LABEL: Record<string, Key> = {
  default: "ctl.mode.ask",
  plan: "ctl.mode.plan",
  acceptEdits: "ctl.mode.acceptEdits",
  "read-only": "ctl.mode.readOnly",
  ask: "ctl.mode.ask",
  auto: "ctl.mode.auto",
  bypassPermissions: "ctl.mode.bypass",
  "full-access": "ctl.mode.fullAccess",
};
const MODE_HINT: Record<string, Key> = {
  default: "ctl.hint.claudeAsk",
  plan: "ctl.hint.plan",
  acceptEdits: "ctl.hint.acceptEdits",
  "read-only": "ctl.hint.readOnly",
  ask: "ctl.hint.codexAsk",
  auto: "ctl.hint.auto",
  bypassPermissions: "ctl.hint.bypass",
  "full-access": "ctl.hint.fullAccess",
};
/** Where one agent's mode shares a value with another's and means something else: Claude Code's `auto` is its own classifier
 *  mode, Codex's is auto inside the folder's sandbox. */
const AGENT_LABEL: Partial<Record<AgentId, Record<string, Key>>> = { claude: { auto: "ctl.mode.claudeAuto" } };
const AGENT_HINT: Partial<Record<AgentId, Record<string, Key>>> = { claude: { auto: "ctl.hint.claudeAuto" } };

export const modesOf = (agent: AgentId): readonly string[] => MODES[agent] ?? [];

/** The mode a workflow's lane starts in, for an agent that has modes here: the one that asks (Claude Code's Ask, Codex's Ask).
 *  Plan and Read-only are more careful still, but they change nothing, so a workflow's steps could not be done in them. */
export const ASK_MODE: Partial<Record<AgentId, string>> = { claude: "default", codex: "ask" };
/** The mode a lane starts in again (a restart, the app coming back, a kept pick for the next chat), from the one it was in: the
 *  same, except that the two that skip every ask are never carried over (item 355); none then, so the start takes the careful one. */
export const startAgain = (agent: string, mode: string | undefined): string | undefined => (skipsEveryAsk(agent, mode) ? undefined : mode);
/** The mode's name as the composer row shows it; a mode the agent runs that manut does not offer reads "Agent's own". `agent` picks
 *  the agent's own name where two agents share a value (`auto`). */
export const modeLabel = (mode: string | undefined, agent?: string): string => {
  const key = (mode && AGENT_LABEL[agent as AgentId]?.[mode]) || (mode ? MODE_LABEL[mode] : undefined);
  return key ? t(key) : t("ctl.mode.own");
};
export const modeHint = (mode: string, agent?: string): string => {
  const key = AGENT_HINT[agent as AgentId]?.[mode] ?? MODE_HINT[mode];
  return key ? t(key) : "";
};

// A reasoning level is named by chat/box/effort.ts's `effortTitle` (item 132): the agent's own word with a capital, in
// English in every language, on the chat box's effort card and its chip.

/** How full the context is, as the agent counted it: "38k / 200k · 19%". Null when it said nothing usable. */
export function usageText(u: { used: number; max: number } | undefined): { text: string; pct: number } | null {
  if (!u || !(u.max > 0) || !(u.used >= 0)) return null;
  const pct = Math.min(100, Math.round((u.used / u.max) * 100));
  return { text: t("ctl.context", { used: tokens(u.used), max: tokens(u.max), pct }), pct };
}

/** 950 -> "950", 41250 -> "41k", 1000000 -> "1M", 1250000 -> "1.3M". */
export function tokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  const m = n / 1_000_000;
  return `${Number.isInteger(Math.round(m * 10) / 10) ? Math.round(m) : (Math.round(m * 10) / 10).toFixed(1)}M`;
}

// ---- steer queue sessions ------------------------------------------------------------------------
//
// A message sent while a turn runs waits in manut (a bubble with the ↵ mark) and goes out when the turn ends. Steer
// hands it to the running turn through the agent's own mid-turn input (src-tauri/src/agent_chat.rs `Input::Steer`):
// Codex app-server `turn/steer`, pi / oh-my-pi / OmO rpc `steer`, Claude Code a stream-json user message written
// mid-turn. ACP agents and DSH run one prompt at a time and have none.

/** The agents that take a steer. Mirrors `steers` in src-tauri/src/agent_chat.rs (pinned by its tests). */
export const STEERS: readonly AgentId[] = ["claude", "codex", "pi", "omp", "omo"];
export const steersOf = (agent: string): boolean => (STEERS as readonly string[]).includes(agent);

export type QueueOff = Partial<Record<"now" | "steer" | "edit" | "delete", string>>;

/** Which of a waiting message's buttons (↵ ↓ ×) are off, each with its one-line reason; null = no buttons. `held`: manut
 *  still holds it (it can change); otherwise the agent has it and only it can say when it takes it. */
export function queueOff(agent: string, label: string, held: boolean, waiting: boolean): QueueOff | null {
  if (!held && !waiting) return null;
  if (!held) {
    const why = t("sqs.handed", { agent: label });
    return { now: why, steer: why, edit: why, delete: why };
  }
  return steersOf(agent) ? {} : { steer: t("sqs.noSteer", { agent: label }) };
}
