import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { MAX_DELIVERIES, TeamMail, type MailStorage } from "../../../packages/team-mail/src/index";
import { largestRecord } from "../../../packages/team-mail/test/helpers";
import { mailContract } from "../../../packages/team-mail/test/mail-contract";
import type { Env } from "../src/index";

// Item 385a: the team's mail (packages/team-mail) on the storage it was written for. The package runs its contract in
// memory, and this runs the same one on a real workspace object's own storage in workerd, so what is promised about one
// message being taken once, and about a step that fails changing nothing, is held by the real thing. Nothing in the Worker
// uses the mail yet; item 385b puts it behind the workspace object, with the one-line adapter below.

const onDurableObject = (storage: DurableObjectStorage): MailStorage => ({
  transaction: (step) => storage.transactionSync(() => step(storage.kv)),
});

/// A workspace object that no other test has touched, for each test.
async function withStorage(body: (storage: MailStorage) => void): Promise<void> {
  const { TENANT } = env as unknown as Env;
  const stub = TENANT.get(TENANT.idFromName(`team-mail-${crypto.randomUUID()}`));
  await runInDurableObject(stub, (_, state) => body(onDurableObject(state.storage)));
}

mailContract("on a Durable Object", withStorage);

describe("the largest mail there can be, on a Durable Object", () => {
  it("is kept whole and read again", () => withStorage((storage) => {
    const { key, workspaceId, value } = largestRecord();
    storage.transaction((kv) => kv.put(key, value));
    expect(storage.transaction((kv) => kv.get(key))).toEqual(value);
    expect(new Set(value.messages).size).toBe(2 * MAX_DELIVERIES);
    // The mail reads it as its own. All of its work is over, so nothing is unfinished.
    expect(new TeamMail(storage, workspaceId).unfinished()).toEqual([]);
  }));
});
