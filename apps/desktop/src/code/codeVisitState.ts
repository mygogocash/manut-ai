// The Code visit and its preferences stay on this Mac, beside the shop's first-run state. No choice here has a session,
// bridge or provider-write capability. Kit's level remains the existing project's preference, not an agent permission mode.
import { useSyncExternalStore } from "react";
import type { AccountGroup } from "../lib/protocol";
import { changes } from "../lib/changes";
import { writeStored } from "../state/prefs";
import { asksFirst, type AgentId } from "../sessions/agents";
import type { SessionHost } from "../sessions/host";
import type { AccountHost } from "../settings/accounts/native";
import { isCpa } from "../settings/accounts/rules";
import { signinAgent, type ProviderView, type SignIn } from "../settings/providers/model";
import { setLevel, updateKitProjects } from "./project";
import type { KitLevel } from "@manut/member-grants";

export const CODE_VISIT_KEY = "manut.code.visit";
export const CODE_PREFS_KEY = "manut.code.preferences";
/** The cards of the first visit, in the order they are asked. "start" comes first (UX G06 #1114) so a new builder can choose
 *  Make a page or Open a repository before detailed setup. "view" is last (item 251a): what the person wants to see of Kit's
 *  work. A visit kept at any earlier step resumes there, and a finished or skipped visit never comes back: detailed choices are
 *  always in Settings › Under the hood › Code. */
export const VISIT_STEPS = ["start", "project", "agent", "dial", "view"] as const;
export type VisitStep = (typeof VISIT_STEPS)[number];
export type VisitStage = VisitStep | "done";
/** Entry choice on the first card: describe a page in plain words, or open a repository folder. */
export type VisitEntry = "page" | "repo";
interface CodePreferences { project: string | null; agent: AgentId | null }
type Snapshot = CodePreferences & { stage: VisitStage };
const listeners = changes();
let cache: Snapshot | null = null;

function nextVisitStep(stage: VisitStage, all = false): VisitStage {
  return all || stage === "done" ? "done" : (VISIT_STEPS[VISIT_STEPS.indexOf(stage) + 1] ?? "done");
}

function read(key: string): string | null {
  try { return typeof localStorage === "undefined" ? null : localStorage.getItem(key); } catch { return null; }
}

/** The project and the agent a saved record chooses. A record that cannot be read chooses nothing, and so does a project that is
 *  not an absolute path or an agent that never asks first (pi and OmO). It is pure so that the default view can ask the same
 *  question of the same record (`codeView.ts`: a project or an agent chosen on the first visit shows a person used Code). */
export function parseCodePreferences(raw: string | null): Pick<Snapshot, "project" | "agent"> {
  let prefs: Partial<CodePreferences> = {};
  try { prefs = JSON.parse(raw ?? "{}") ?? {}; } catch { /* An unreadable preference chooses nothing. */ }
  return {
    project: typeof prefs.project === "string" && /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(prefs.project) ? prefs.project : null,
    agent: typeof prefs.agent === "string" && asksFirst(prefs.agent as AgentId) ? prefs.agent as AgentId : null,
  };
}

export function codePreferences(): Snapshot {
  if (cache) return cache;
  const stage = read(CODE_VISIT_KEY);
  cache = {
    stage: stage === "done" || VISIT_STEPS.includes(stage as VisitStep) ? stage as VisitStage : "start",
    ...parseCodePreferences(read(CODE_PREFS_KEY)),
  };
  return cache;
}

function put(patch: Partial<Snapshot>): void {
  const next = { ...codePreferences(), ...patch };
  cache = next;
  if (patch.stage !== undefined) writeStored(CODE_VISIT_KEY, next.stage);
  if (patch.project !== undefined || patch.agent !== undefined) writeStored(CODE_PREFS_KEY, JSON.stringify({ project: next.project, agent: next.agent }));
  listeners.emit();
}

/** Next and Skip have the same order. Only Skip all ends the remaining cards. */
export const advanceCodeVisit = (all = false): void => put({ stage: nextVisitStep(codePreferences().stage, all) });
export const chooseCodeProject = (project: string): void => put({ project });

/** Check again at the press, so a stale or fabricated NO_ASKS row cannot become the preferred agent. */
export function chooseCodeAgent(id: string, offered: readonly ProviderView[]): void {
  if (visitAgents(offered).some((v) => v.id === id)) put({ agent: id as AgentId });
}

export function chooseCodeLevel(root: string, level: KitLevel): void {
  if (root) updateKitProjects((p) => setLevel(p, root, level));
}

export const visitAgents = (views: readonly ProviderView[]): ProviderView[] => views.filter((v) => asksFirst(v.id as AgentId));

export interface VisitProviders { views: ProviderView[]; signins: Record<string, SignIn> }

/** Read the same active-account sign-in as Providers, without its version runs, auto-switch, login or writes. A status read
 *  that fails is unknown, never signed in by inference. The caller can retry a failed provider list in place. */
export async function readVisitProviders(
  host: Pick<SessionHost, "providers" | "providerSignin">,
  accounts: Pick<AccountHost, "list" | "status">,
  listAccounts: () => Promise<AccountGroup[]>,
): Promise<VisitProviders> {
  const views = visitAgents(await host.providers?.() ?? []);
  const signins: Record<string, SignIn> = {};
  const groups = await (accounts.list ? accounts.list() : listAccounts()).catch(() => []);
  for (const v of views) {
    if (!v.found || !v.signin) continue;
    const group = groups.find((g) => g.cli === v.id);
    const account = group?.accounts.find((a) => a.id === (group.active ?? "default"));
    const active = group && account && !isCpa(account) && ["claude", "codex", "grok"].includes(group.cli)
      ? await accounts.status(group.cli, group.active ?? "default").catch(() => null) : null;
    const signin = active ?? (signinAgent(v.id) ? await host.providerSignin?.(v.id).catch(() => null) : null);
    if (signin) signins[v.id] = signin;
  }
  return { views, signins };
}

export const subscribeCodePreferences = listeners.subscribe;
export const useCodePreferences = (): Snapshot => useSyncExternalStore(subscribeCodePreferences, codePreferences, codePreferences);
/** Tests model a quit by discarding only the in-memory copy. */
export const resetCodeVisit = (): void => { cache = null; };
