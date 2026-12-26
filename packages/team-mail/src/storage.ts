/// Where the mail is kept: a synchronous key-value store whose writes are all kept or none of them are.
///
/// A Durable Object has exactly this on the live service, `storage.transactionSync` around `storage.kv`, so its adapter is
/// one line (`apps/api/test/team-mail-storage.test.ts` runs the whole contract on a real one). Practice keeps its mail in
/// memory. OpenBot's mailbox wrote its whole state to a database on each change, and this port stands where that write was.
///
/// It is synchronous on purpose. With no `await` between reading the mail and writing it, two calls can never both take
/// the same message, and a step that throws leaves the mail as it was.
export interface MailKv {
  /// A copy of the value, or undefined when there is none.
  get(key: string): unknown;
  put(key: string, value: unknown): void;
  delete(key: string): unknown;
}

export interface MailStorage {
  /// Runs `step` and keeps what it wrote. When it throws, keeps nothing of it and throws the same error on.
  transaction<T>(step: (kv: MailKv) => T): T;
}

/// Mail held in memory, for Practice and for tests. Several workspaces can share one, as they can share a real store: each
/// mail reads and writes only the keys made from its own workspace's id.
export function memoryMailStorage(): MailStorage {
  let kept = new Map<string, unknown>();
  return {
    transaction(step) {
      const staged = new Map(kept);
      const result = step({
        get: (key) => structuredClone(staged.get(key)),
        put: (key, value) => {
          staged.set(key, structuredClone(value));
        },
        delete: (key) => staged.delete(key),
      });
      kept = staged;
      return result;
    },
  };
}
