import { runInDurableObject } from "cloudflare:test";
import type { ThreadRecord } from "../src/chat-store";
import { bindings } from "./people-fixtures";

// What the tests of Manut's chat share (chat.test.ts, companion.test.ts, chat-jobs-kept.test.ts): chat records written straight into
// a workspace's object, as nothing else can fill a chat in a test, since the hour lets sixty messages through.

export const objectOf = (tenant: string) => bindings.TENANT.get(bindings.TENANT.idFromName(`t:${tenant}`));

/// Rewrites the workspace's chat records, as a test plants a chat's count: the hour's limit keeps a real one from filling.
export async function plant(tenant: string, change: (threads: ThreadRecord[]) => ThreadRecord[]): Promise<void> {
  await runInDurableObject(objectOf(tenant), async (_instance, state) => {
    const key = `chat-threads:${encodeURIComponent(tenant)}`;
    await state.storage.put(key, change((await state.storage.get<ThreadRecord[]>(key)) ?? []));
  });
}

/// A chat's id of the shape `sortableId` mints, for planted records.
export const plantedId = (n: number) => `cht-${n.toString(36).padStart(9, "0")}-000-${n.toString(16).padStart(8, "0")}`;
export const plantedThread = (n: number, extra: Partial<ThreadRecord> = {}): ThreadRecord =>
  ({ id: plantedId(n), title: `Planted ${n}`, createdAt: 1_000 + n, updatedAt: 1_000 + n, count: 2, next: 3, ...extra });
