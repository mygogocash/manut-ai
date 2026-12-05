// Each agent's minimum version, and the line that updates it (item 260b). Settings › Providers already shows the version
// an agent's program prints (`providerVersion`); a version older than its minimum here gets a quiet "older" and the line
// that updates it, so a chat that fails on an old CLI is not the first sign.
//
// The minimums are the OLDEST version each adapter in this repository was built and checked against, not a release
// that is known to break: below it, nothing here has been seen to work. They are placeholders for the owner's real
// figures (#362's "Needs the owner"); changing one is a change to this table alone. Only agents whose version the
// Providers page reads (`VERSION_AGENTS` in src-tauri/src/providers.rs) can be listed.
import { installLine, type AgentId } from "../../sessions/agents";
import { t } from "../../i18n";

export interface Minimum {
  /** The oldest version the app was checked with. */
  min: string;
  /** Where that version comes from in this repository, so the figure can be checked or replaced. */
  why: string;
}

export const MINIMUMS: Readonly<Record<string, Minimum>> = {
  claude: { min: "2.1.322", why: "The chat's recordings (agent_chat/claude.rs, claude-9 to claude-14) are Claude Code 2.1.322 and newer." },
  codex: { min: "0.167.0", why: "The app-server chat was recorded with Codex 0.167 and its options read from 0.169 (agent_chat/codex.rs, providers.rs)." },
  opencode: { min: "1.19.5", why: "Its ask rules are read for 1.19.5 (opencode agent list) and 2.3.0 (debug agents), and nothing older (acp_chat.rs)." },
  gemini: { min: "0.65.0", why: "Its options and settings files were read from Gemini CLI 0.65.0 (providers.rs)." },
  grok: { min: "1.0.93", why: "Its ACP chat, session modes and sign-in line were read from Grok Build 1.0.93 (acp_chat.rs, providers.rs)." },
  "cursor-agent": { min: "2026.11.22", why: "Its asks and sign-in status were recorded with Cursor Agent 2026.11.22 (acp_chat.rs, providers.rs)." },
  agy: { min: "1.5.17", why: "Its options were read from Antigravity 1.5.17 and a real turn recorded with 1.5.18 (providers.rs, acp_chat.rs)." },
};

/** The numbers of a version token: "2.1.322" -> [2, 1, 322]. What follows a `-` or `+` (a pre-release, a build or a
 *  commit) is left out, so "0.167.0-alpha.3" counts as 0.167.0 and an unusual suffix never reads as older. Null when the
 *  token does not start with a number. */
export function versionParts(v: string): number[] | null {
  const core = v.trim().replace(/^v/i, "").split(/[-+\s]/)[0] ?? "";
  if (!/^\d+(\.\d+)*$/.test(core)) return null;
  return core.split(".").map(Number);
}

/** True only when `installed` is known to be older than `min`. Anything that cannot be read is not older: the page says
 *  nothing rather than guess. */
export function olderThan(installed: string, min: string): boolean {
  const a = versionParts(installed);
  const b = versionParts(min);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/** The agent's minimum when its installed `version` is older than it, else null. */
export function tooOld(agent: string, version: string | undefined): Minimum | null {
  const m = MINIMUMS[agent];
  return m && version && olderThan(version, m.min) ? m : null;
}

/** The line that updates the agent: its own install line, which installs the newest release over the old one (npm's
 *  `i -g`, and the installers Grok and oh-my-pi give). "" when the app knows none (Cursor, Antigravity, the App Store
 *  edition): the page then says to update it the way it was installed. */
export const upgradeLine = (agent: AgentId): string => installLine(agent);

/** What an agent older than its minimum says: the minimum and the line that updates it, or "" when it is not older or its
 *  version could not be read. */
export function oldNote(id: string, version: string | undefined): string {
  const m = tooOld(id, version);
  if (!m) return "";
  const cmd = upgradeLine(id);
  return cmd ? t("prov.oldVersion", { min: m.min, cmd }) : t("prov.oldVersionPlain", { min: m.min });
}
