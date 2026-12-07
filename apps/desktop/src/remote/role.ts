// What a machine is kept for (docs/multi-machine.md, part 14; item 278e). It is set at the machine, in Settings, Sharing and access, and kept
// in the machine's page storage as `manut.remote.role`, beside the local road's switch (`LOCAL_KEY` in state.ts). It is read again at every
// use and never cached, so a change made at the machine, in this window or another, holds from the next request.
//
// A role narrows the new work a machine takes on from afar and is never a permission: a start it lets through still needs the connection's
// level, its passkey, the agent's Ask mode and every ask of the lane through approval-core. So a role that is lost, unreadable or edited by
// hand reads as Anything, which opens nothing a level does not already allow. Settings keeps the name of each project beside its id, so it
// can say which one has gone; the names never leave the machine (`roleStatus` sends ids only).

/** The page storage key; the only place this machine's role lives. */
export const ROLE_KEY = "manut.remote.role";
/** Most projects "These projects only" may name. */
export const ROLE_PROJECTS_MAX = 20;
/** A project id is the base64url SHA-256 of its folder (fromMachine.ts), 43 characters; a longer one is not one of ours. */
const ID_MAX = 128;
const NAME_MAX = 200;

/** A project a role names: its id as `projects` lists it, and its name as it read when the person ticked it. */
export interface RoleProject {
  readonly id: string;
  readonly name: string;
}

export type RoleKind = "any" | "projects" | "named";
export type MachineRole =
  /** The default, and what every machine did before roles. */
  | { readonly kind: "any" }
  /** Never the Freest pick: new work from afar only when a person names this machine. The clients hold that, not the machine, which cannot
   *  tell a named pick from a Freest one (part 14). */
  | { readonly kind: "named" }
  /** New work from afar only in these projects. An empty list refuses every start from afar. */
  | { readonly kind: "projects"; readonly projects: readonly RoleProject[] };

/** What `status` says of a role. The ids go only to a connection that may read `projects`; any other is told the kind alone, so no connection
 *  learns what it could not already read. */
export type RoleStatus = { kind: "any" } | { kind: "named" } | { kind: "projects"; projects?: string[] };

export const ANYTHING: MachineRole = Object.freeze({ kind: "any" });
const NAMED: MachineRole = Object.freeze({ kind: "named" });

type Store = Pick<globalThis.Storage, "getItem" | "setItem">;
function browserStore(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** A role from what was kept. Anything not understood is Anything; within "These projects only", an entry that is not a project is left out
 *  and so are repeats and every project past the twentieth, so a hand-edited record can only narrow. */
export function parseRole(value: unknown): MachineRole {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return ANYTHING;
  const { kind, projects } = value as Record<string, unknown>;
  if (kind === "named") return NAMED;
  if (kind !== "projects" || !Array.isArray(projects)) return ANYTHING;
  const kept: RoleProject[] = [];
  const seen = new Set<string>();
  for (const raw of projects) {
    if (kept.length >= ROLE_PROJECTS_MAX) break;
    if (raw === null || typeof raw !== "object") continue;
    const { id, name } = raw as Record<string, unknown>;
    if (typeof id !== "string" || id.length === 0 || id.length > ID_MAX || seen.has(id)) continue;
    seen.add(id);
    kept.push({ id, name: typeof name === "string" ? name.slice(0, NAME_MAX) : "" });
  }
  return { kind: "projects", projects: kept };
}

/** This machine's role, read now. */
export function readRole(store: Store | undefined = browserStore()): MachineRole {
  try {
    const raw = store?.getItem(ROLE_KEY);
    return raw ? parseRole(JSON.parse(raw)) : ANYTHING;
  } catch {
    return ANYTHING;
  }
}

/** Keeps a role; false when it could not be kept, in which case the role stays as it was. What is kept is what `parseRole` reads back, so the
 *  cap of twenty and the one-entry-per-project rule hold for what Settings writes too. */
export function writeRole(role: MachineRole, store: Store | undefined = browserStore()): boolean {
  try {
    if (!store) return false;
    store.setItem(ROLE_KEY, JSON.stringify(parseRole(role)));
    return true;
  } catch {
    return false;
  }
}

/** Whether this role takes new work from afar in the project with this id. Only "These projects only" refuses: "Only when picked by name" is
 *  the clients' to hold, and an empty list takes nothing. This is the one rule both `start` guards use (serve.ts before any passkey challenge,
 *  fromMachine.ts just before the lane opens), so the two cannot disagree. */
export function roleTakes(role: MachineRole, project: string): boolean {
  return role.kind !== "projects" || role.projects.some((p) => p.id === project);
}

/** `status`'s word for a role: the kind, and for "These projects only" the ids of the projects this machine lists now. A project it no longer
 *  lists is left out, so a client never offers a start the machine would refuse as `no_project`. */
export function roleStatus(role: MachineRole, listed: readonly string[]): RoleStatus {
  if (role.kind !== "projects") return { kind: role.kind };
  const here = new Set(listed);
  return { kind: "projects", projects: role.projects.map((p) => p.id).filter((id) => here.has(id)) };
}

/** The role's projects this machine no longer lists, for Settings to name ("Shop website is no longer on this machine."). */
export function roleGone(role: MachineRole, listed: readonly string[]): readonly RoleProject[] {
  if (role.kind !== "projects") return [];
  const here = new Set(listed);
  return role.projects.filter((p) => !here.has(p.id));
}

/** A role as `set_role` asks for it from afar (item 278g): the projects as the ids `projects` lists, never names, which stay on the machine. */
export type RoleWanted = { readonly kind: "any" } | { readonly kind: "named" } | { readonly kind: "projects"; readonly projects: readonly string[] };

/** A `set_role` request's role, read strictly, or null. Unlike `parseRole`, which reads what this machine kept and may only narrow it, this reads
 *  what another device sent, and a passkey will bind it: so anything odd refuses the request whole rather than being trimmed into a role the
 *  person did not see. Only `kind`, and `projects` beside "These projects only"; at most twenty ids, none repeated. An empty list is a role
 *  Settings can hold too (every start from afar refused), so it is taken. */
export function readRoleWanted(value: unknown): RoleWanted | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw);
  if ((raw.kind === "any" || raw.kind === "named") && keys.length === 1) return { kind: raw.kind };
  if (raw.kind !== "projects" || keys.length !== 2 || !Array.isArray(raw.projects) || raw.projects.length > ROLE_PROJECTS_MAX) return null;
  const ids = raw.projects as unknown[];
  if (!ids.every((id): id is string => typeof id === "string" && id.length > 0 && id.length <= ID_MAX) || new Set(ids).size !== ids.length) return null;
  return { kind: "projects", projects: [...ids] };
}

/** The role to keep for a `set_role`, with each project's name as this machine lists it now; null when one of its projects is not listed here. */
export function roleFromAfar(wanted: RoleWanted, listed: readonly RoleProject[]): MachineRole | null {
  if (wanted.kind !== "projects") return { kind: wanted.kind };
  const projects: RoleProject[] = [];
  for (const id of wanted.projects) {
    const here = listed.find((p) => p.id === id);
    if (!here) return null;
    projects.push({ id, name: here.name });
  }
  return { kind: "projects", projects };
}

/** The role after the person picks a kind in Settings. "These projects only" starts with none ticked, which refuses every start from afar
 *  until they tick one: narrowing to nothing is the safe state to be in while they choose, and Settings says so (`role.pick.empty`). Picking the
 *  kind that is already chosen changes nothing. */
export function chooseKind(role: MachineRole, kind: RoleKind): MachineRole {
  if (kind === role.kind) return role;
  return kind === "projects" ? { kind, projects: [] } : { kind };
}

/** The role after the person ticks or unticks `project`. Settings shows only the projects this machine lists, so those it no longer lists are
 *  dropped from the role here, and a project it does not list cannot be ticked. A twenty-first is not added: the page disables the box, and
 *  this holds the cap whatever the page does. */
export function tick(role: MachineRole, project: RoleProject, on: boolean, listed: readonly string[]): MachineRole {
  const here = new Set(listed);
  const kept = (role.kind === "projects" ? role.projects : []).filter((p) => here.has(p.id) && p.id !== project.id);
  return { kind: "projects", projects: on && here.has(project.id) ? [...kept, project].slice(0, ROLE_PROJECTS_MAX) : kept };
}
