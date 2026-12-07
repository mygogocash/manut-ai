// Work uses the sessions store, never a second agent transport. Project ids and picture indexes select only things this
// machine already lists; a request never supplies a filesystem path, agent mode, shell command or arbitrary fetch URL.
import { toBase64Url } from "@manut/remote-channel";
import { readToolVersions, type ToolVersions } from "@manut/machine-client";
import { splitMedia } from "../chat/parts/mediaLines";
import { diskWarn } from "../lib/disk";
import { maskSecrets } from "../lib/secrets";
import { t } from "../i18n";
import { agentsAtOnce } from "../jobs/rules";
import { asksFirst, folderName, sessionMode, type AgentId } from "../sessions/agents";
import type { SessionsStore } from "../sessions/sessions";
import type { SessionHost } from "../sessions/host";
import { askOpen, askFrom, type Store } from "../state/store";
import { addedFolders, getFolderPrefs } from "../sessions/folders";
import { machineText } from "./manage";
import { pendingMachineInputs } from "./updateGate";
import { ANYTHING, roleFromAfar, roleStatus, roleTakes, type MachineRole, type RoleWanted } from "./role";
import type { MachineStatus } from "./work";
import type { UpdateActivity } from "./update";
import type { MachineProject, MachineWork, PictureChunk, ProjectIdentity } from "./work";

export const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
export const PICTURE_CHUNK_BYTES = 32 * 1024;
export interface MachineDeps {
  sessions: Pick<SessionsStore, "getState" | "loadAgents" | "openLane" | "route" | "routeFile" | "byKey" | "machineLoad">;
  store: Pick<Store, "getState" | "actions">;
  host: Pick<SessionHost, "machineMemory" | "diskWatch" | "laneProjects">;
  identity(cwd: string): Promise<ProjectIdentity | null>;
  signedIn(agent: AgentId): Promise<boolean>;
  telemetry?(): Promise<Pick<MachineStatus, "version" | "keepAwake" | "update"> & { name?: string }>;
  /** Which simulator tools this machine has (item 277), read from the shell's cheap look for them, which starts no tool. */
  tools?(): Promise<{ ios: boolean; android: boolean; versions?: ToolVersions } | null>;
  /** What this machine is kept for (part 14, item 278e), read at each use: from the machine's page storage in the app (role.ts `readRole`).
   *  Left out, the machine is for Anything. */
  role?(): MachineRole;
  /** Keeps a role in the machine's page storage (role.ts `writeRole`); false when it could not be kept. Left out, the role is changed only at the
   *  machine and `set_role` is not served (item 278g). */
  keepRole?(role: MachineRole): boolean;
  /** The ids of item 107's editors installed here, for `status` (item 278k, editorsHost.ts `installed`). Left out, status names none. */
  editors?(): Promise<string[]>;
}

/** The update's idle rule reads every chat, including an empty one that has already started its first turn. */
export function machineActivity(d: Pick<MachineDeps, "store" | "sessions">): UpdateActivity {
  const state = d.store.getState();
  const turns = Object.entries(state.chats).flatMap(([key, chat]) => chat.turn ? [{
    id: JSON.stringify([key, chat.turn.id]), title: machineText(askFrom(state, key)),
  }] : []);
  const pending = new Set(pendingMachineInputs(d.store.actions));
  for (const [key, chat] of Object.entries(state.chats)) {
    if (chat.pendingTurn || chat.queue?.length || chat.steering || chat.items.some((item) => item.kind === "user" && item.wait === "queued")) pending.add(key);
  }
  for (const key of pending) {
    if (!state.chats[key]?.turn) turns.push({ id: JSON.stringify([key, "pending-input"]), title: machineText(askFrom(state, key)) });
  }
  // A lane preparing its process and an agent's own terminal are conservatively busy even before a chat turn exists.
  for (const row of d.sessions.getState().list) {
    if (row.status !== "starting" && !(row.view === "terminal" && row.status === "running")) continue;
    const key = `agent:${row.id}`;
    if (state.chats[key]?.turn) continue;
    turns.push({ id: JSON.stringify([key, `${row.status}:${row.startedAt}`]), title: machineText(row.title || row.agentTitle || row.agent) });
  }
  const asks = Object.values(state.chats).reduce((n, chat) => n + chat.items.filter((item) =>
    (item.kind === "approval" || item.kind === "clarify") && askOpen(chat.items, item)).length, 0);
  return { turns, asks };
}

/** Browser decoding strips metadata, refuses SVG, and scales an oversized raster before it crosses the channel. */
export async function raster(blob: Blob): Promise<{ mime: string; bytes: Uint8Array } | null> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(blob.type) || blob.size > 25 * 1024 * 1024) return null;
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const begins = (bytes: readonly number[], at = 0) => bytes.every((b, i) => header[at + i] === b);
  // A renamed SVG is still SVG. Check the file signature before handing it to a browser decoder.
  if (blob.type === "image/png" && !begins([137, 80, 78, 71, 13, 10, 26, 10])
    || blob.type === "image/jpeg" && !begins([255, 216, 255])
    || blob.type === "image/webp" && !(begins([82, 73, 70, 70]) && begins([87, 69, 66, 80], 8))) return null;
  const bitmap = await createImageBitmap(blob);
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40_000_000) return null;
    const canvas = document.createElement("canvas");
    let scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height));
    for (let i = 0; i < 6; i++, scale *= 0.65) {
      canvas.width = Math.max(1, Math.floor(bitmap.width * scale));
      canvas.height = Math.max(1, Math.floor(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const encoded = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, blob.type, 0.85));
      if (encoded && encoded.size <= MAX_PICTURE_BYTES && ["image/png", "image/jpeg", "image/webp"].includes(encoded.type)) return { mime: encoded.type, bytes: new Uint8Array(await encoded.arrayBuffer()) };
    }
    return null;
  } finally { bitmap.close(); }
}

export function knownMachineProjects(d: Pick<MachineDeps, "sessions" | "host">) {
  const folders = async () => [...new Set([
    ...d.sessions.getState().list.map((r) => r.cwd),
    ...d.sessions.getState().recent.map((r) => r.cwd),
    ...await d.host.laneProjects?.() ?? [],
    // A folder the person added to the Code page (a new project, or one a move made) is known to the app, and so is offered.
    ...addedFolders(getFolderPrefs()),
  ])].filter(Boolean).slice(0, 200);
  const knownProjects = async () => Promise.all((await folders()).map(async (cwd) => ({
    id: toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cwd)))),
    name: maskSecrets(folderName(cwd)), cwd,
  })));
  return knownProjects;
}

/** The folder a terminal from afar may start in: null for the user's home, a listed project's folder for its id, and
 *  undefined for any other word, so a request can never name a folder the machine did not list itself. */
export function terminalFolder(known: () => Promise<readonly { id: string; cwd: string }[]>): (project: string | null) => Promise<string | null | undefined> {
  return async (project) => project === null ? null : (await known()).find((p) => p.id === project)?.cwd;
}

export function fromMachine(d: MachineDeps, image = raster): MachineWork {
  const knownProjects = knownMachineProjects(d);
  const projects = async () => {
    const listed: (MachineProject & { cwd: string })[] = [];
    // Each identity uses the shell's git runner. Reading in order avoids starting a process for every saved folder at once.
    for (const project of await knownProjects()) listed.push({
      ...project, identity: await d.identity(project.cwd),
    });
    return listed;
  };
  const agents = async () => {
    await d.sessions.loadAgents();
    return Promise.all((d.sessions.getState().agents ?? []).filter((a) => asksFirst(a.id) && sessionMode([a], { agent: a.id, open: "chat" }) === "chat").map(async (a) => {
      const installed = !!a.path, enabled = !a.off, signedIn = installed && await d.signedIn(a.id);
      return { id: a.id, name: maskSecrets(a.name || a.label), installed, enabled, signedIn, ready: installed && enabled && signedIn };
    }));
  };
  // Read each time it is used and never kept here: a role changed at the machine holds from the next request (role.ts).
  const role = () => d.role?.() ?? ANYTHING;
  // A role from afar names projects by id; the names kept beside them are this machine's own, read now, so the names never cross the wire.
  const wantedRole = async (wanted: RoleWanted) => roleFromAfar(wanted, wanted.kind === "projects" ? (await knownProjects()).map(({ id, name }) => ({ id, name })) : []);
  const keepRole = d.keepRole;
  return {
    projects: async () => (await projects()).map(({ cwd: _cwd, ...project }) => project),
    role,
    ...(keepRole ? {
      checkRole: async (wanted: RoleWanted) => (await wantedRole(wanted)) ? null : "no_project",
      setRole: async (wanted: RoleWanted, may: Parameters<MachineWork["start"]>[1]) => {
        const next = await wantedRole(wanted);
        if (!next) return "no_project";
        // Asked after the read, so a connection narrowed or unpaired while the person touched, or while the projects were read, keeps nothing.
        const denied = may();
        if (denied) return denied;
        return keepRole(next) ? null : "not_taken";
      },
    } : {}),
    status: async () => {
      const [memory, disk, ready, editors] = await Promise.all([d.host.machineMemory?.() ?? null, d.host.diskWatch(diskWarn()), agents(), d.editors?.().catch(() => []) ?? null]);
      const activity = machineActivity(d);
      const telemetry = await d.telemetry?.();
      // A shell that cannot say leaves the field out, so a client reads "unknown" and not "has none".
      const tools = await d.tools?.().catch(() => null) ?? null;
      // Versions are read again here whatever the shell handed over, so only plain numbers ever leave this machine (item 277b).
      const versions = readToolVersions(tools?.versions);
      // The ids a role names are read against what this machine lists now, so only "These projects only" pays for the listing.
      const kept = role();
      const listed = kept.kind === "projects" ? (await knownProjects()).map((v) => v.id) : [];
      return { memory, atOnce: agentsAtOnce(memory), ...d.sessions.machineLoad(), disk: { level: disk.level, free: disk.free_bytes }, agents: ready,
        asks: activity.asks, lanes: activity.turns, ...(tools ? { tools: { ios: tools.ios, android: tools.android, ...(versions ? { versions } : {}) } } : {}), ...telemetry, name: machineText(telemetry?.name ?? "") || t("rm.work.machine"), role: roleStatus(kept, listed), ...(editors ? { editors } : {}) };
    },
    start: async (p, may) => {
      const project = (await knownProjects()).find((v) => v.id === p.project);
      if (!project) return { ok: false, why: "no_project" };
      if (!(await agents()).some((a) => a.id === p.agent && a.ready)) return { ok: false, why: "agent_unavailable" };
      if ((await d.host.diskWatch(diskWarn())).level === "critical") return { ok: false, why: "disk_critical" };
      // The role is asked again here, with the level, after everything this start awaited (part 14): serve.ts already refused a start outside
      // it before any passkey challenge, and this holds when it changed while the person used their passkey. It rides in `may`, so a lane that
      // waits for its place is asked again when its turn comes, as the level is, and never opens outside the role.
      const mayOpen: typeof may = () => may() ?? (roleTakes(role(), project.id) ? null : "role");
      const denied = mayOpen();
      if (denied) return { ok: false, why: denied };
      const result = await d.sessions.openLane({ agent: p.agent, cwd: project.cwd, title: p.title, first: p.message, from: "remote", model: p.model, effort: p.effort }, mayOpen);
      return result.ok ? { ok: true, chat: `agent:${result.id}` } : { ok: false, why: "not_started" };
    },
    send: async (chat, message, may) => {
      const session = d.sessions.byKey(chat);
      if (!session || session.view !== "chat" || sessionMode(d.sessions.getState().agents, session) !== "chat") return "no_chat";
      const denied = may();
      if (denied) return denied;
      return await d.sessions.route(session.id, message) ? null : "not_taken";
    },
    sendFile: async (chat, message, file, may) => {
      const session = d.sessions.byKey(chat);
      if (!session || session.view !== "chat" || sessionMode(d.sessions.getState().agents, session) !== "chat") return "no_chat";
      const denied = may();
      if (denied) return denied;
      // Masked here as well as by the shell's gate, so the agent never sees a key the person pasted even where no shell checked
      // it (masking text already masked changes nothing). The words go nowhere but the session's own folder and the agent.
      const masked = { name: maskSecrets(file.name), text: maskSecrets(file.text) };
      return await d.sessions.routeFile(session.id, message, masked, may);
    },
    picture: async (p): Promise<PictureChunk | null> => {
      const item = d.store.getState().chats[p.chat]?.items.find((i) => (i.kind === "user" || i.kind === "assistant") && i.id === p.message);
      if (!item || item.kind !== "user" && item.kind !== "assistant" || item.held) return null;
      const files = item.files ?? [];
      let blob: Blob;
      if (p.index < files.length) {
        const f = files[p.index];
        // Only a locally created bubble preview can be fetched, never a client-supplied address.
        if (f.kind !== "image" || !f.url?.startsWith("blob:")) return null;
        blob = await (await fetch(f.url)).blob();
      } else {
        const path = splitMedia(item.text).paths[p.index - files.length];
        if (!path || !/\.(png|jpe?g|webp)$/i.test(path)) return null;
        const media = await d.store.actions.readMedia(p.chat, path);
        if (!media.data_base64 || media.remote || !["image/png", "image/jpeg", "image/webp"].includes(media.mime) || media.size > 25 * 1024 * 1024) return null;
        blob = await (await fetch(`data:${media.mime};base64,${media.data_base64}`)).blob();
      }
      const got = await image(blob);
      if (!got || !["image/png", "image/jpeg", "image/webp"].includes(got.mime) || got.bytes.length > MAX_PICTURE_BYTES || p.offset >= got.bytes.length || p.offset % PICTURE_CHUNK_BYTES !== 0) return null;
      return { mime: got.mime, data: toBase64Url(got.bytes.slice(p.offset, p.offset + PICTURE_CHUNK_BYTES)), total: got.bytes.length, offset: p.offset };
    },
  };
}
