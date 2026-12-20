// Builds the command palette's "Files and drafts" source group (UX U02 #1130): combines active lane files,
// workspace-scoped local drafts (stashed and per-chat unsent drafts), and workspace team-made drafts/files.
// Every row verifies workspace and destination authorization before opening, and never sends, publishes, or deletes.
import type { Stashed } from "../app/stash";
import { t } from "../i18n";
import { HOME_BOX } from "../pages/home";
import { draftWords } from "../pages/HomeDrafts";
import type { MadeItem } from "../runtime/made";
import { folderName } from "../sessions/agents";
import { chatTarget } from "../state/store";
import type { ThreadRow } from "../threads/types";
import type { IconName } from "../ui/icons";
import type { Row } from "./registry";

/** Maximum number of lane files scanned into the palette's Files and drafts candidates so huge trees stay fast. */
export const LANE_FILES_CANDIDATE_CAP = 500;

export interface FilesDraftsInput {
  /** The active workspace id when the candidates were built, or null when no workspace switcher is active. */
  workspace: string | null;
  /** Active coding lane files (only present when a lane offers its files in developer view). */
  laneFiles: { paths: readonly string[]; open(path: string): void } | null;
  /** Workspace-scoped stashed drafts (from app/stash.ts). */
  stashed: readonly Stashed[];
  /** Workspace-scoped per-chat unsent drafts (from app/drafts.ts). */
  chatDrafts: Readonly<Record<string, string>>;
  /** Remote team-made drafts/files returned by made.list for the active workspace. */
  made: readonly MadeItem[];
  /** Authorized team members visible in the active workspace. */
  bots: readonly { name: string; displayName: string }[];
  /** Known threads per member in the active workspace. */
  threads: Readonly<Record<string, readonly ThreadRow[]>>;
  /** Known local coding sessions. */
  sessions: readonly { id: string; title?: string; agentTitle?: string; promptTitle?: string; cwd?: string }[];
  /** Navigation callbacks; `isCurrentWorkspace` and `isAuthorizedForMade` re-check workspace and role right before opening. */
  actions: {
    isCurrentWorkspace: () => boolean;
    /** Optional role/ownership re-check for remote team-made items; defaults to `isCurrentWorkspace`. */
    isAuthorizedForMade?: () => boolean;
    openHome: () => void;
    openBot: (bot: string) => void;
    openThread: (bot: string, thread: string) => void;
    openSession: (id: string) => void;
    openDraft: (jobId: string) => void;
    openJob: (jobId: string) => void;
    openArtifacts: () => void;
    takeStash: (entry: Stashed) => void;
  };
}

function madeIcon(kind: MadeItem["kind"]): IconName {
  if (kind === "sheet") return "table";
  if (kind === "file") return "file";
  return "file-text";
}

function resolveChatDraftTarget(
  key: string,
  bots: ReadonlyMap<string, string>,
  threads: Readonly<Record<string, readonly ThreadRow[]>>,
  sessions: readonly { id: string; title?: string; agentTitle?: string; promptTitle?: string; cwd?: string }[],
  actions: FilesDraftsInput["actions"],
): { place: string; open: () => void } | null {
  if (key === HOME_BOX) {
    return { place: t("drafts.home"), open: actions.openHome };
  }
  if (key.startsWith("agent:")) {
    const id = key.slice(6);
    const rec = sessions.find((s) => s.id === id);
    if (!rec) return null;
    const place = rec.title || rec.agentTitle || rec.promptTitle || (rec.cwd ? folderName(rec.cwd) : id);
    return { place, open: () => actions.openSession(id) };
  }
  const { bot, session } = chatTarget(key);
  const displayName = bots.get(bot);
  if (!displayName) return null;
  if (!session) {
    return { place: displayName, open: () => actions.openBot(bot) };
  }
  const row = (threads[bot] ?? []).find((r) => r.thread === session);
  if (!row) return null;
  return {
    place: `${displayName} / ${row.title || t("thread.untitled")}`,
    open: () => actions.openThread(bot, session),
  };
}

/** Builds Files and drafts candidates for the active workspace, local entries first so they remain usable offline. */
export function filesDraftsRows(input: FilesDraftsInput): Row[] {
  const rows: Row[] = [];
  const botMap = new Map(input.bots.map((b) => [b.name, b.displayName]));
  const guardWorkspace = () => input.actions.isCurrentWorkspace();

  // 1. Local active-lane files (immediate, offline-safe).
  if (input.laneFiles) {
    const { paths, open } = input.laneFiles;
    const cap = Math.min(paths.length, LANE_FILES_CANDIDATE_CAP);
    for (let i = 0; i < cap; i += 1) {
      const path = paths[i];
      rows.push({
        id: `file:${path}`,
        label: path,
        hint: t("pal.file"),
        keywords: [path],
        icon: "file",
        run: () => open(path),
      });
    }
  }

  // 2. Local stashed drafts belonging strictly to the active workspace (immediate, offline-safe).
  for (const entry of input.stashed) {
    if (input.workspace !== null && entry.shop !== "" && entry.shop !== input.workspace) continue;
    const words = draftWords(entry.text);
    const label = words || t("drafts.onlyFiles");
    const fileNames = entry.files.map((f) => f.name);
    rows.push({
      id: `draft:stash:${entry.id}`,
      label,
      hint: t("pal.draft"),
      keywords: [entry.text, ...fileNames].filter(Boolean),
      icon: "file-text",
      authorize: guardWorkspace,
      run: () => {
        if (!guardWorkspace()) return;
        input.actions.takeStash(entry);
      },
    });
  }

  // 3. Local per-chat unsent drafts whose destination is authorized and still present in this workspace.
  for (const [key, text] of Object.entries(input.chatDrafts)) {
    if (!text.trim()) continue;
    const target = resolveChatDraftTarget(key, botMap, input.threads, input.sessions, input.actions);
    if (!target) continue;
    const label = draftWords(text);
    if (!label) continue;
    rows.push({
      id: `draft:chat:${key}`,
      label,
      hint: t("pal.draftIn", { place: target.place }),
      keywords: [text, target.place],
      icon: "file-text",
      authorize: guardWorkspace,
      run: () => {
        if (!guardWorkspace()) return;
        target.open();
      },
    });
  }

  // 4. Remote workspace team-made drafts and files (from made.list).
  const guardMade = () => (input.actions.isAuthorizedForMade ? input.actions.isAuthorizedForMade() : guardWorkspace());
  for (const item of input.made) {
    const who = botMap.get(item.who) ?? item.who;
    rows.push({
      id: `made:${item.id}`,
      label: item.title,
      hint: who,
      keywords: [item.kind, who],
      icon: madeIcon(item.kind),
      authorize: guardMade,
      run: () => {
        if (!guardMade()) return;
        if (item.chat?.job) {
          if (item.status === "draft") input.actions.openDraft(item.chat.job);
          else input.actions.openJob(item.chat.job);
        } else {
          input.actions.openArtifacts();
        }
      },
    });
  }

  return rows;
}
