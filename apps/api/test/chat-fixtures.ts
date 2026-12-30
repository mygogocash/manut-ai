import { runInDurableObject } from "cloudflare:test";
import { chatOrderCursor, threadFileBytes, type ChatMeta, type ThreadRecord } from "../src/chat-store";
import { bindings } from "./people-fixtures";

// What the tests of Manut's chat share (chat.test.ts, companion.test.ts, chat-jobs-kept.test.ts): chat records written straight into
// a workspace's object, as nothing else can fill a chat in a test, since the hour lets sixty messages through.

export const objectOf = (tenant: string) => bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));

const enc = encodeURIComponent;

async function deletePrefix(storage: DurableObjectStorage, prefix: string): Promise<void> {
  const keys = [...(await storage.list({ prefix })).keys()];
  for (let i = 0; i < keys.length; i += 128) await storage.delete(keys.slice(i, i + 128));
}

/// Rewrites the workspace's chat records, as a test plants a chat's count: the hour's limit keeps a real one from filling.
/// Preserves the workspace's current schema: if already migrated to V2 (`chat-meta:<tenant>`), rewrites V2 per-chat records,
/// indexes, and counters in sync; otherwise writes legacy `chat-threads:<tenant>` so pre-write reads and lazy migration are
/// exercised naturally.
export async function plant(tenant: string, change: (threads: ThreadRecord[]) => ThreadRecord[]): Promise<void> {
  await runInDurableObject(objectOf(tenant), async (_instance, state) => {
    const t = enc(tenant);
    const metaKey = `chat-meta:${t}`;
    const legacyKey = `chat-threads:${t}`;
    const existingMeta = await state.storage.get<ChatMeta>(metaKey);
    if (existingMeta?.version !== 2) {
      const current = (await state.storage.get<ThreadRecord[]>(legacyKey)) ?? [];
      await state.storage.put(legacyKey, change(current));
      return;
    }
    const current = [...(await state.storage.list<ThreadRecord>({ prefix: `chat-thread:${t}:` })).values()];
    const next = change(current);
    await deletePrefix(state.storage, `chat-thread:${t}:`);
    await deletePrefix(state.storage, `chat-order:${t}:`);
    await state.storage.delete([`chat-pinned:${t}`, `chat-companion:${t}`, legacyKey]);
    const companions: string[] = [];
    const pinned: string[] = [];
    let taskThreads = 0;
    let taskMessages = 0;
    let taskFiles = 0;
    let taskFileBytes = 0;
    const batch: Record<string, unknown> = {};
    for (const record of next) {
      batch[`chat-thread:${t}:${record.id}`] = record;
      if (record.companion) {
        companions.push(record.id);
      } else {
        batch[`chat-order:${t}:${chatOrderCursor(record)}`] = 1;
        if (record.pinned === true) pinned.push(record.id);
        taskThreads += 1;
        taskMessages += record.count;
        taskFiles += record.files ?? 0;
        taskFileBytes += threadFileBytes(record);
      }
    }
    if (companions.length > 0) batch[`chat-companion:${t}`] = companions;
    if (pinned.length > 0) batch[`chat-pinned:${t}`] = pinned;
    batch[metaKey] = {
      version: 2,
      orderRev: existingMeta.orderRev,
      taskThreads,
      taskMessages,
      taskFiles,
      taskFileBytes,
    } satisfies ChatMeta;
    const entries = Object.entries(batch);
    for (let i = 0; i < entries.length; i += 128) {
      await state.storage.put(Object.fromEntries(entries.slice(i, i + 128)));
    }
  });
}

/// Clears any V2 chat keys and writes strictly the legacy `chat-threads:<tenant>` array for lazy carryover tests.
export async function plantLegacy(tenant: string, threads: ThreadRecord[]): Promise<void> {
  await runInDurableObject(objectOf(tenant), async (_instance, state) => {
    const t = enc(tenant);
    await deletePrefix(state.storage, `chat-thread:${t}:`);
    await deletePrefix(state.storage, `chat-order:${t}:`);
    await state.storage.delete([`chat-meta:${t}`, `chat-pinned:${t}`, `chat-companion:${t}`]);
    await state.storage.put(`chat-threads:${t}`, threads);
  });
}

/// A chat's id of the shape `sortableId` mints, for planted records.
export const plantedId = (n: number) => `cht-${n.toString(36).padStart(9, "0")}-000-${n.toString(16).padStart(8, "0")}`;
export const plantedThread = (n: number, extra: Partial<ThreadRecord> = {}): ThreadRecord =>
  ({ id: plantedId(n), title: `Planted ${n}`, createdAt: 1_000 + n, updatedAt: 1_000 + n, count: 2, next: 3, ...extra });
