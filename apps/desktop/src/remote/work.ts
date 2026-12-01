// The machine's Work boundary, supplied by fromMachine.ts. It has no socket, agent transport or approval action of its own.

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
  picture(request: PictureRequest): Promise<PictureChunk | null>;
}
