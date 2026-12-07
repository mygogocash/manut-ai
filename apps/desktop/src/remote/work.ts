// The machine's Work boundary, supplied by fromMachine.ts. It has no socket, agent transport or approval action of its own.
import type { MachineRole, RoleStatus, RoleWanted } from "./role";

export const WORK_IDLE_MS = 15 * 60_000;
export interface MachineStatus {
  name: string;
  memory: number | null;
  atOnce: number;
  working: number;
  waiting: number;
  disk: { level: "ok" | "low" | "critical"; free: number };
  agents: { id: string; name: string; ready: boolean; installed?: boolean; enabled?: boolean; signedIn?: boolean }[];
  version?: string;
  update?: { newest: string | null; state: "idle" | "waiting" | "installing" | "failed"; reason: string | null };
  asks?: number;
  keepAwake?: boolean;
  tailscale?: "off" | "starting" | "on" | "failed";
  roads?: { relay: boolean; tailnet: boolean; local?: boolean };
  lanes?: { id: string; title: string }[];
  pairing?: { phase: string; link?: string; expiresAt?: number };
  /** Which phone simulator tools this machine has (item 277): names only, so a client and the freest rule can tell a machine that
   *  can run a simulator without asking it to list any. Left out when the shell cannot say. */
  tools?: { ios: boolean; android: boolean; versions?: { xcode?: string; emulator?: string; platformTools?: string } };
  /** What this machine is kept for (part 14, item 278e). The project ids of "These projects only" are for a connection that may read
   *  `projects` alone (serve.ts `#statusFor`). A machine that sends no role is read as Anything, as one built before roles is. */
  role?: RoleStatus;
  /** The ids of item 107's editors installed on this machine (item 278k, part 15), told only to a connection that may open one
   *  (serve.ts `#statusFor`). */
  editors?: string[];
}
export interface ProjectIdentity { remote: string; first: string }
export interface MachineProject { id: string; name: string; identity: ProjectIdentity | null }
export interface WorkStart { project: string; agent: string; title: string; message: string; model?: string; effort?: string }
export interface PictureRequest { chat: string; message: string; index: number; offset: number }
export interface PictureChunk { mime: string; data: string; total: number; offset: number }
/** Rechecked after asynchronous preparation, and again when a queued lane is admitted. */
export type MayWork = () => string | null;
export interface MachineWork {
  status(): Promise<MachineStatus>;
  projects(): Promise<MachineProject[]>;
  start(request: WorkStart, may: MayWork): Promise<{ ok: true; chat: string } | { ok: false; why: string }>;
  send(chat: string, message: string, may: MayWork): Promise<string | null>;
  /** Words and one text file, already checked (item 343b), handed to the chat's agent as the Mac's own attach hands a file.
   *  Left out, the machine does not serve `send_file`, and a phone does not offer it. */
  sendFile?(chat: string, message: string, file: { readonly name: string; readonly text: string }, may: MayWork): Promise<string | null>;
  picture(request: PictureRequest): Promise<PictureChunk | null>;
  /** What this machine is kept for, read now and never kept by the caller (part 14): serve.ts refuses a `start` outside it as `role` before any
   *  passkey challenge, and `start` asks again just before its lane opens. Left out, the machine is for Anything. */
  role?(): MachineRole;
  /** Keeps a role asked for from afar (item 278g), after the passkey: null once kept, or why not (`no_project` for a project no longer listed,
   *  `not_taken` when it could not be kept). It asks `may` after its own reads, so a connection narrowed meanwhile changes nothing. Left out,
   *  the machine does not serve `set_role`, and the role is changed only at the machine. */
  setRole?(role: RoleWanted, may: MayWork): Promise<string | null>;
  /** What `setRole` would refuse before anything is kept, read without the git identities `projects` costs, so serve.ts can refuse before any
   *  passkey challenge. Null when it would keep it. Served with `setRole`. */
  checkRole?(role: RoleWanted): Promise<string | null>;
}
