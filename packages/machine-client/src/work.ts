// The Work wire boundary. It reads only known fields and binds passkeys to the exact request shown on this channel.
import { DEFAULT_GRANT, covers, isGrant, readRemoteEditors, ruleFor, type Grant, type RemoteEditorId } from "@manut/remote-channel";
import type { Message } from "./session";

/** What a machine says it is kept for (docs/multi-machine.md, part 14, item 278e's `status`). The ids are the ones `projects` lists, and a machine tells them only
 *  to a connection that may read `projects`; to any other it sends the kind alone, which reads here as no project named. A machine from before roles
 *  sends none, and then `MachineStatus.role` is left out, which every pick reads as Anything. */
export type MachineRoleStatus = { kind: "any" } | { kind: "named" } | { kind: "projects"; projects: string[] };
/** The most projects "These projects only" may name, as the machine holds it (apps/desktop's role.ts): a `set_role` naming more is not sent (item 278g). */
export const ROLE_PROJECTS_MAX = 20;
export interface MachineStatus {
  name: string;
  atOnce: number;
  working: number;
  waiting: number;
  disk: { level: "ok" | "low" | "critical"; free: number };
  agents: { id: string; name: string; ready: boolean; installed?: boolean; enabled?: boolean; signedIn?: boolean }[];
  role?: MachineRoleStatus;
  version?: string;
  update?: { newest: string | null; state: "idle" | "waiting" | "installing" | "failed"; reason: string | null };
  asks?: number;
  keepAwake?: boolean;
  tailscale?: "off" | "starting" | "on" | "failed";
  /** The roads the machine has on. `local` is the local-network door (item 108j); a machine without it says nothing of it. */
  roads?: { relay: boolean; tailnet: boolean; local?: boolean };
  lanes?: { id: string; title: string }[];
  pairing?: { phase: string; link?: string; expiresAt?: number };
  /** The editors of item 107's list the machine has (item 278k), ids only, told to a connection that may open one. */
  editors?: RemoteEditorId[];
  /** Which phone simulator tools the machine has (item 277): Xcode's for an iPhone, Android Studio's for Android. Names only, no
   *  versions or paths. A machine built before it says nothing, which is read as unknown and never as "has none". */
  tools?: { ios: boolean; android: boolean; versions?: ToolVersions };
}
/** The versions of the phone simulator tools (item 277b): Xcode's, and the Android SDK's emulator and platform-tools. Each is dot
 *  separated numbers only, since it reaches another machine's screen; one that is anything else is left out. */
export interface ToolVersions { xcode?: string; emulator?: string; platformTools?: string }
const VERSION = /^\d{1,9}(\.\d{1,9}){0,3}$/;
/** Reads versions from anything, keeping only the three names and only plain numbers. A bad one costs that version, never the status:
 *  it is shown to the person and nothing decides on it. Undefined when none is left. */
export function readToolVersions(raw: unknown): ToolVersions | undefined {
  const r = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!r) return undefined;
  const out: ToolVersions = {};
  for (const k of ["xcode", "emulator", "platformTools"] as const) { const v = r[k]; if (typeof v === "string" && v.length <= 24 && VERSION.test(v)) out[k] = v; }
  return Object.keys(out).length ? out : undefined;
}
export interface MachineInfo {
  status: MachineStatus;
  grant: Grant;
  requests: string[];
  binding: string;
  /// The machine says it answers a `catchup` that asks for it with the chat's changes (docs/multi-machine.md, part 13). It
  /// stands at the top of `status`, beside `binding`, because it is about this machine's answers and not about its work. Only
  /// a machine that says so is ever sent `compact: true`; absent means it does not know the field.
  compact?: true;
}
export interface MachineProject { id: string; name: string; identity: { remote: string; first: string } | null }
export interface WorkStart { project: string; agent: string; title: string; message: string; model?: string; effort?: string }
const object = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** A role as the machine's `status` says it, or null for one that is not. Only the fields a role has are kept. The machine lists at most 20 projects, and
 *  this takes up to the 200 that `projects` may list, so a longer list is a message no machine of ours made. */
function readRole(value: unknown): MachineRoleStatus | null {
  const role = object(value);
  if (!role) return null;
  if (role.kind === "any" || role.kind === "named") return { kind: role.kind };
  if (role.kind !== "projects") return null;
  if (role.projects === undefined) return { kind: "projects", projects: [] };
  const ids = role.projects;
  if (!Array.isArray(ids) || ids.length > 200 || !ids.every((id): id is string => typeof id === "string")) return null;
  return { kind: "projects", projects: [...ids] };
}

export function readMachine(message: Message): MachineInfo | null {
  const s = object(message.status), disk = object(s?.disk);
  if (message.t !== "status" || !s || typeof s.name !== "string" || !count(s.atOnce) || s.atOnce < 1 || !count(s.working) || !count(s.waiting)
    || !disk || !["ok", "low", "critical"].includes(String(disk.level)) || !count(disk.free) || !Array.isArray(s.agents)
    || !isGrant(message.grant) || !Array.isArray(message.requests) || !message.requests.every((r) => typeof r === "string") || typeof message.binding !== "string") return null;
  const agents: MachineStatus["agents"] = [];
  for (const raw of s.agents) {
    const a = object(raw);
    if (!a || typeof a.id !== "string" || typeof a.name !== "string" || typeof a.ready !== "boolean") return null;
    const flags: Pick<MachineStatus["agents"][number], "installed" | "enabled" | "signedIn"> = {};
    for (const key of ["installed", "enabled", "signedIn"] as const) {
      if (a[key] !== undefined && typeof a[key] !== "boolean") return null;
      if (typeof a[key] === "boolean") flags[key] = a[key];
    }
    agents.push({ id: a.id, name: a.name, ready: a.ready, ...flags });
  }
  const extra: Partial<MachineStatus> = {};
  if (s.version !== undefined) { if (typeof s.version !== "string") return null; extra.version = s.version; }
  if (s.role !== undefined) { const role = readRole(s.role); if (!role) return null; extra.role = role; }
  if (s.asks !== undefined) { if (!count(s.asks)) return null; extra.asks = s.asks; }
  if (s.keepAwake !== undefined) { if (typeof s.keepAwake !== "boolean") return null; extra.keepAwake = s.keepAwake; }
  if (s.tailscale !== undefined) { if (!["off", "starting", "on", "failed"].includes(String(s.tailscale))) return null; extra.tailscale = s.tailscale as NonNullable<MachineStatus["tailscale"]>; }
  if (s.roads !== undefined) {
    const roads = object(s.roads);
    if (!roads || typeof roads.relay !== "boolean" || typeof roads.tailnet !== "boolean" || roads.local !== undefined && typeof roads.local !== "boolean") return null;
    extra.roads = { relay: roads.relay, tailnet: roads.tailnet, ...(typeof roads.local === "boolean" ? { local: roads.local } : {}) };
  }
  if (s.lanes !== undefined) {
    if (!Array.isArray(s.lanes) || s.lanes.length > 1000) return null;
    extra.lanes = [];
    for (const raw of s.lanes) { const lane = object(raw); if (!lane || typeof lane.id !== "string" || typeof lane.title !== "string") return null; extra.lanes.push({ id: lane.id, title: lane.title }); }
  }
  if (s.tools !== undefined) {
    const tools = object(s.tools);
    if (!tools || typeof tools.ios !== "boolean" || typeof tools.android !== "boolean") return null;
    const versions = readToolVersions(tools.versions);
    extra.tools = { ios: tools.ios, android: tools.android, ...(versions ? { versions } : {}) };
  }
  if (s.update !== undefined) {
    const u = object(s.update);
    if (!u || u.newest !== null && typeof u.newest !== "string" || !["idle", "waiting", "installing", "failed"].includes(String(u.state)) || u.reason !== null && typeof u.reason !== "string") return null;
    extra.update = { newest: u.newest as string | null, state: u.state as NonNullable<MachineStatus["update"]>["state"], reason: u.reason as string | null };
  }
  if (s.editors !== undefined) {
    // Ids of 107's list only: a status naming anything else is not read, as any other field out of shape is not.
    const editors = readRemoteEditors(s.editors);
    if (!editors) return null;
    extra.editors = editors;
  }
  if (s.pairing !== undefined) {
    const p = object(s.pairing);
    if (!p || typeof p.phase !== "string" || p.link !== undefined && typeof p.link !== "string" || p.expiresAt !== undefined && !count(p.expiresAt)) return null;
    extra.pairing = { phase: p.phase, ...(typeof p.link === "string" ? { link: p.link } : {}), ...(typeof p.expiresAt === "number" ? { expiresAt: p.expiresAt } : {}) };
  }
  return { status: { name: s.name, atOnce: s.atOnce, working: s.working, waiting: s.waiting, disk: { level: disk.level as MachineStatus["disk"]["level"], free: disk.free }, agents, ...extra },
    grant: { level: message.grant.level, terminal: message.grant.terminal, manage: message.grant.manage }, requests: [...message.requests], binding: message.binding,
    // Only the word `true` counts: a machine that sends anything else, or nothing, is one that does not take the field.
    ...(message.compact === true ? { compact: true as const } : {}) };
}

export function readProjects(value: unknown): MachineProject[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;
  const projects: MachineProject[] = [];
  for (const raw of value) {
    const p = object(raw), identity = object(p?.identity);
    if (!p || typeof p.id !== "string" || typeof p.name !== "string" || (p.identity !== null && (!identity || typeof identity.remote !== "string" || typeof identity.first !== "string"))) return null;
    projects.push({ id: p.id, name: p.name, identity: identity ? { remote: identity.remote as string, first: identity.first as string } : null });
  }
  return projects;
}

// A machine from before status existed retains exactly the original phone actions. Work always needs metadata.
const LEGACY = ["list", "open", "catchup", "allow", "reply", "stop", "notify"];
export function mayRequest(info: MachineInfo | null, name: string, request: Message = {}, own = false): boolean {
  const rule = ruleFor(name, request, own);
  return !!rule && (info ? info.requests.includes(name) && covers(info.grant, rule) : LEGACY.includes(name) && covers(DEFAULT_GRANT, rule));
}

// Match serve.ts's explicit payload construction and property order, never a spread of caller-controlled fields.
export function startPayload(p: WorkStart): WorkStart {
  return { project: p.project, agent: p.agent, title: p.title, message: p.message,
    ...(p.model === undefined ? {} : { model: p.model }), ...(p.effort === undefined ? {} : { effort: p.effort }) };
}
