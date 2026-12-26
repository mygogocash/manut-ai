import {
  MAX_DELIVERIES, MAX_ID_CHARS, MAX_PAUSED, MAX_WORKSPACE_ID_CHARS, TeamMail, memoryMailStorage, type Closed, type Delivery,
  type FinishResult, type MailStorage, type Receipt, type SendResult,
} from "../src/index";

/// Names for the tests: a bakery's workspace, the person who owns it, and members of its team.
export const WORKSPACE = "ws-bakery";
export const OWNER = { kind: "person", personId: "owner" } as const;
export const member = (memberId: string, turnId: string) => ({ kind: "member", memberId, turnId }) as const;

/// The receipt of a message that was taken, failing the test at once if it was refused.
export function sent(result: SendResult): Receipt {
  if (!result.ok) throw new Error(`expected the message to be taken, but it was refused: ${result.reason}`);
  return result.receipt;
}

/// What came of a turn that was under way, failing the test at once if none was.
export function ended(result: FinishResult): Closed {
  if (!result.ended) throw new Error("expected the turn to be under way");
  return { waitsFor: result.waitsFor, answer: result.answer };
}

/// A member's day in the tests: it reads its next message, works on it, and ends the turn.
export class Desk {
  #turns = 0;
  readonly mail: TeamMail;

  constructor(storage: MailStorage, workspaceId = WORKSPACE) {
    this.mail = new TeamMail(storage, workspaceId);
  }

  /// A new key or turn id, never used before in this test.
  fresh(prefix: string): string {
    this.#turns += 1;
    return `${prefix}-${this.#turns}`;
  }

  /// Takes a member's next message and begins on it.
  begin(memberId: string, turnId = this.fresh(memberId)): { turnId: string; read: Delivery } {
    const read = this.mail.startNext(memberId, turnId);
    if (!read) throw new Error(`expected ${memberId} to have something to read`);
    if (!this.mail.markRunning(memberId, turnId)) throw new Error(`expected ${memberId} to begin`);
    return { turnId, read };
  }

  /// Asks others from within a turn.
  ask(memberId: string, turnId: string, to: readonly string[], text: string): Receipt {
    return sent(this.mail.send({ key: this.fresh("call"), from: member(memberId, turnId), to, text }));
  }

  say(memberId: string, turnId: string, text: string): Closed {
    return ended(this.mail.finishTurn(memberId, turnId, { status: "completed", text }));
  }

  /// What waits for a member, as the words alone.
  waiting(memberId: string): string[] {
    return this.mail.queue(memberId).deliveries.map((delivery) => delivery.text);
  }
}

/// Storage in memory that notes the name of every record it is told to write.
export function watched(): { readonly storage: MailStorage; readonly written: string[] } {
  const inner = memoryMailStorage();
  const written: string[] = [];
  const storage: MailStorage = {
    transaction: (step) => inner.transaction((kv) => step({
      get: (key) => kv.get(key),
      delete: (key) => kv.delete(key),
      put: (key, value) => {
        written.push(key);
        kv.put(key, value);
      },
    })),
  };
  return { storage, written };
}

/// The largest record there can ever be, without the words: a question to one member for each place in the mail, an answer
/// to each, as many held queues as there may be, and every id as long as it may be, in letters that take the most room.
///
/// Each question and answer add as much as the ones before, so a tenth of them is made and then copied ten times. They are
/// real copies, because a structured clone keeps an object that is there twice only once.
export function largestRecord(): {
  readonly key: string;
  readonly workspaceId: string;
  readonly value: { readonly messages: readonly unknown[]; readonly paused: readonly string[] };
} {
  const storage = memoryMailStorage();
  const id = (value: string) => value.padEnd(MAX_ID_CHARS, "ข");
  const workspaceId = "ข".repeat(MAX_WORKSPACE_ID_CHARS);
  const mail = new TeamMail(storage, workspaceId, { newId: () => crypto.randomUUID() });
  const failed = { status: "failed", reason: "r".repeat(64) } as const;
  for (let n = 0; n < MAX_DELIVERIES / 10; n += 1) {
    sent(mail.send({ key: id(`call-${n}`), from: member(id("nam"), id(`job-${n}`)), to: [id("ton")], text: "?" }));
    for (const reader of ["ton", "nam"]) {
      mail.startNext(id(reader), id(`${reader}-${n}`));
      ended(mail.finishTurn(id(reader), id(`${reader}-${n}`), failed));
    }
  }
  const key = `team-mail:${encodeURIComponent(workspaceId)}`;
  const { messages, ...rest } = storage.transaction((kv) => kv.get(key)) as { messages: unknown[] };
  const paused = Array.from({ length: MAX_PAUSED }, (_, index) => id(`member-${index}`));
  return { key, workspaceId, value: { ...rest, messages: Array.from({ length: 10 }, () => structuredClone(messages)).flat(), paused } };
}
