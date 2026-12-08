// The phone's sealed offline copy (item 345, docs/decisions/345-offline-cache.md): the page's side of the offline plugin
// (src-tauri/offline). The plugin seals what the page read with AES-256-GCM under a Keychain key the page never sees,
// bound to the person and workspace, and keeps nothing until the person turns it on in Settings › Storage. This reads its
// answers field by field into the shared views' `OfflineStore` (@manut/mobile-ui), and turns every refusal, and a plugin
// that is not there (a browser preview of the app), into a code the views read.
import type { OfflineEntry, OfflineOpened, OfflinePendingRemoval, OfflineRefusal, OfflineResult, OfflineStatus, OfflineStore } from "@manut/mobile-ui";
import { invoke } from "@tauri-apps/api/core";
import type { PluginCall } from "./api";

const PLUGIN = "manut-offline";
const command = (name: string) => `plugin:${PLUGIN}|${name}`;
const REFUSALS: readonly OfflineRefusal[] = ["off", "cancelled", "locked", "invalid", "failed"];
const KINDS: readonly OfflineEntry["kind"][] = ["thread", "message", "feed"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const ok = <T,>(value: T): OfflineResult<T> => ({ ok: true, value });
const no = (refusal: OfflineRefusal): OfflineResult<never> => ({ ok: false, refusal });

/** The refusal a thrown call is: the plugin's code when it is one, else `failed`. Tauri rejects with the plugin's message,
 *  which is the code itself (OfflinePlugin.swift `run`). */
function refusalOf(error: unknown): OfflineRefusal {
  const code = typeof error === "string" ? error : isRecord(error) && typeof error.code === "string" ? error.code : null;
  return REFUSALS.find((r) => r === code) ?? "failed";
}

function statusOf(answer: unknown): OfflineStatus | null {
  if (!isRecord(answer) || typeof answer.on !== "boolean") return null;
  const bytes = answer.bytes;
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0) return null;
  return { on: answer.on, bytes };
}

function pendingRemovalOf(value: unknown): OfflinePendingRemoval | null {
  if (!isRecord(value)) return null;
  const { workspace, person, chatId, stage, existsCount, confirmed } = value;
  if (typeof workspace !== "string" || !workspace || workspace.length > 200) return null;
  if (person !== null && person !== undefined && (typeof person !== "string" || !person || person.length > 200)) return null;
  if (typeof chatId !== "string" || !chatId || chatId.length > 200) return null;
  if (stage !== "pending" && stage !== "watch" && stage !== "cleanup") return null;
  if (typeof existsCount !== "number" || !Number.isSafeInteger(existsCount) || existsCount < 0 || existsCount > 10) return null;
  if (confirmed !== undefined && confirmed !== null && typeof confirmed !== "boolean") return null;
  return {
    workspace,
    person: person ?? null,
    chatId,
    stage,
    existsCount,
    ...(typeof confirmed === "boolean" ? { confirmed } : {}),
  };
}

function pendingRemovalsOf(answer: unknown): readonly OfflinePendingRemoval[] | null {
  if (!isRecord(answer) || !Array.isArray(answer.records)) return null;
  const out: OfflinePendingRemoval[] = [];
  for (const item of answer.records) {
    const parsed = pendingRemovalOf(item);
    if (parsed) out.push(parsed);
  }
  return out;
}

function entryOf(value: unknown): OfflineEntry | null {
  if (!isRecord(value)) return null;
  const { kind, id, at, body } = value;
  const known = KINDS.find((k) => k === kind);
  if (!known || typeof id !== "string" || !id || typeof at !== "number" || !Number.isFinite(at) || typeof body !== "string") return null;
  return { kind: known, id, at, body };
}

function openedOf(answer: unknown): OfflineOpened | null | undefined {
  if (!isRecord(answer)) return undefined;
  if (answer.snapshot === null || answer.snapshot === undefined) return null;
  const { person, workspace, snapshot } = answer;
  if (typeof person !== "string" || typeof workspace !== "string" || !isRecord(snapshot)) return undefined;
  const { savedAt, entries } = snapshot;
  if (typeof savedAt !== "number" || !Number.isFinite(savedAt) || !Array.isArray(entries)) return undefined;
  return { scope: { person, workspace }, savedAt, entries: entries.map(entryOf).filter((e): e is OfflineEntry => e !== null) };
}

/** The store over the plugin. Every call answers; none throws. */
export function phoneOffline(call: PluginCall = invoke): OfflineStore {
  async function status(name: string, args?: Record<string, unknown>): Promise<OfflineResult<OfflineStatus>> {
    try {
      const value = statusOf(await call(command(name), args));
      return value ? ok(value) : no("failed");
    } catch (error) {
      return no(refusalOf(error));
    }
  }
  return {
    status: () => status("status"),
    turnOn: (reason) => status("turn_on", { reason }),
    turnOff: () => status("turn_off"),
    clear: () => status("clear"),
    clearScope: (scope) => status("clear", { workspace: scope.workspace, ...(scope.person !== null ? { person: scope.person } : {}) }),
    put: (scope, entries, now, reason) =>
      status("put", {
        reason,
        person: scope.person,
        workspace: scope.workspace,
        now,
        entries: entries.map(({ kind, id, at, body }) => ({ kind, id, at, body })),
      }),
    read: async (reason, scope) => {
      try {
        const opened = openedOf(await call(command("read"), { reason, ...(scope ? { person: scope.person, workspace: scope.workspace } : {}) }));
        return opened === undefined ? no("failed") : ok(opened);
      } catch (error) {
        return no(refusalOf(error));
      }
    },
    pendingRemovals: async () => {
      try {
        const parsed = pendingRemovalsOf(await call(command("pending_removals")));
        return parsed === null ? no("failed") : ok(parsed);
      } catch (error) {
        return no(refusalOf(error));
      }
    },
    savePendingRemovals: async (records) => {
      try {
        await call(command("save_pending_removals"), {
          records: records.map(({ workspace, person, chatId, stage, existsCount, confirmed }) => ({
            workspace,
            person,
            chatId,
            stage,
            existsCount,
            ...(typeof confirmed === "boolean" ? { confirmed } : {}),
          })),
        });
        return ok(null);
      } catch (error) {
        return no(refusalOf(error));
      }
    },
  };
}
