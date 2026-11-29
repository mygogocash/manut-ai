// Work uses the sessions store, never a second agent transport. Project ids and picture indexes select only things this
// machine already lists; a request never supplies a filesystem path, agent mode, shell command or arbitrary fetch URL.
import { toBase64Url } from "@manut/remote-channel";
import { splitMedia } from "../chat/parts/mediaLines";
import { diskWarn } from "../lib/disk";
import { maskSecrets } from "../lib/secrets";
import { t } from "../i18n";
import { agentsAtOnce } from "../jobs/rules";
import { asksFirst, folderName, sessionMode, type AgentId } from "../sessions/agents";
import type { SessionsStore } from "../sessions/sessions";
import type { SessionHost } from "../sessions/host";
import type { Store } from "../state/store";
import type { MachineProject, MachineWork, PictureChunk, ProjectIdentity } from "./work";

export const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
export const PICTURE_CHUNK_BYTES = 32 * 1024;
export interface MachineDeps {
  sessions: Pick<SessionsStore, "getState" | "loadAgents" | "openLane" | "route" | "byKey" | "machineLoad">;
  store: Pick<Store, "getState" | "actions">;
  host: Pick<SessionHost, "machineMemory" | "diskWatch" | "laneProjects">;
  identity(cwd: string): Promise<ProjectIdentity | null>;
  signedIn(agent: AgentId): Promise<boolean>;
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

export function fromMachine(d: MachineDeps, image = raster): MachineWork {
  const folders = async () => [...new Set([
    ...d.sessions.getState().list.map((r) => r.cwd),
    ...d.sessions.getState().recent.map((r) => r.cwd),
    ...await d.host.laneProjects?.() ?? [],
  ])].filter(Boolean).slice(0, 200);
  const knownProjects = async () => Promise.all((await folders()).map(async (cwd) => ({
    id: toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cwd)))),
    name: maskSecrets(folderName(cwd)), cwd,
  })));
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
    return Promise.all((d.sessions.getState().agents ?? []).filter((a) => asksFirst(a.id) && sessionMode([a], { agent: a.id, open: "chat" }) === "chat").map(async (a) => ({ id: a.id, name: maskSecrets(a.name || a.label), ready: !!a.path && !a.off && await d.signedIn(a.id) })));
  };
  return {
    projects: async () => (await projects()).map(({ cwd: _cwd, ...project }) => project),
    status: async () => {
      const [memory, disk, ready] = await Promise.all([d.host.machineMemory?.() ?? null, d.host.diskWatch(diskWarn()), agents()]);
      return { name: t("rm.work.machine"), memory, atOnce: agentsAtOnce(memory), ...d.sessions.machineLoad(), disk: { level: disk.level, free: disk.free_bytes }, agents: ready };
    },
    start: async (p, may) => {
      const project = (await knownProjects()).find((v) => v.id === p.project);
      if (!project) return { ok: false, why: "no_project" };
      if (!(await agents()).some((a) => a.id === p.agent && a.ready)) return { ok: false, why: "agent_unavailable" };
      if ((await d.host.diskWatch(diskWarn())).level === "critical") return { ok: false, why: "disk_critical" };
      const denied = may();
      if (denied) return { ok: false, why: denied };
      const result = await d.sessions.openLane({ agent: p.agent, cwd: project.cwd, title: p.title, first: p.message, from: "remote", model: p.model, effort: p.effort }, may);
      return result.ok ? { ok: true, chat: `agent:${result.id}` } : { ok: false, why: "not_started" };
    },
    send: async (chat, message, may) => {
      const session = d.sessions.byKey(chat);
      if (!session || session.view !== "chat" || sessionMode(d.sessions.getState().agents, session) !== "chat") return "no_chat";
      const denied = may();
      if (denied) return denied;
      return await d.sessions.route(session.id, message) ? null : "not_taken";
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
