/// How the mail is stored, and the strict reading of it.
///
/// Per workspace there is one record with everything but the words (who wrote to whom, where each copy stands, whose queue
/// is held), and one record per message with its words. A Durable Object keeps a value of a few megabytes at most, and a
/// change of one status should not write every long text again.
///
/// The shape and the reader started from OpenBot's `StoredState` and `isStoredState` (see `mail.ts` for the source).

import type { DeliveryStatus, Outcome, Sender } from "./types";
import type { MailKv } from "./storage";

export interface StoredDelivery {
  id: string;
  to: string;
  /// Its place among what waits for the same member: the lowest is read first.
  order: number;
  status: DeliveryStatus;
  turnId: string | null;
  reason: string | null;
}

export interface StoredMessage {
  id: string;
  /// The press of Send or the tool call it came from; null for an answer, which nobody sent.
  key: string | null;
  from: Sender;
  /// The turn a member wrote it in; null for a person's, and for an answer that says a question was never read.
  turnId: string | null;
  replyTo: string | null;
  /// Null for something somebody wrote; for an answer, how the work behind it ended.
  outcome: Outcome | null;
  outcomeReason: string | null;
  cut: boolean;
  talkId: string;
  /// For a member's question, the piece of work it was on when it asked (`rules.ts`, `lineFrom`). Null for anything else.
  line: string | null;
  createdAt: number;
  deliveries: StoredDelivery[];
}

export interface StoredMail {
  version: 1;
  workspaceId: string;
  /// In the order they were sent.
  messages: StoredMessage[];
  paused: string[];
}

/// The stored mail is not in a shape this version knows, or belongs to another workspace. Nothing is read from it and
/// nothing is written over it, because whatever it is, it is somebody's mail.
export class MailUnreadable extends Error {
  constructor() {
    super("The team's mail could not be read, so it was left as it is.");
    this.name = "MailUnreadable";
  }
}

const mailKey = (workspaceId: string) => `team-mail:${encodeURIComponent(workspaceId)}`;
const textKey = (workspaceId: string, messageId: string) =>
  `team-mail-text:${encodeURIComponent(workspaceId)}:${encodeURIComponent(messageId)}`;

export function readMail(kv: MailKv, workspaceId: string): StoredMail {
  const value = kv.get(mailKey(workspaceId));
  if (value === undefined) return { version: 1, workspaceId, messages: [], paused: [] };
  if (!isStoredMail(value) || value.workspaceId !== workspaceId) throw new MailUnreadable();
  return value;
}

export function writeMail(kv: MailKv, mail: StoredMail): void {
  kv.put(mailKey(mail.workspaceId), mail);
}

/// Whether a message has a record of its words. Work that ended any other way than well left none.
const hasText = (message: StoredMessage) => message.outcome === null || message.outcome === "completed";

export function readText(kv: MailKv, workspaceId: string, message: StoredMessage): string {
  if (!hasText(message)) return "";
  const value = kv.get(textKey(workspaceId, message.id));
  // Words that are gone are not the same as nothing said, so a reader never shows one for the other.
  if (typeof value !== "string") throw new MailUnreadable();
  return value;
}

export function writeText(kv: MailKv, workspaceId: string, message: StoredMessage, text: string): void {
  if (hasText(message)) kv.put(textKey(workspaceId, message.id), text);
}

export function deleteText(kv: MailKv, workspaceId: string, message: StoredMessage): void {
  if (hasText(message)) kv.delete(textKey(workspaceId, message.id));
}

const STATUSES: ReadonlySet<unknown> = new Set<DeliveryStatus>([
  "queued", "starting", "running", "completed", "failed", "interrupted", "cancelled",
]);
const OUTCOMES: ReadonlySet<unknown> = new Set<Outcome>(["completed", "failed", "interrupted", "cancelled"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const isStringOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";

function isStoredMail(value: unknown): value is StoredMail {
  return (
    isRecord(value) &&
    value.version === 1 &&
    isString(value.workspaceId) &&
    Array.isArray(value.messages) &&
    value.messages.every(isStoredMessage) &&
    Array.isArray(value.paused) &&
    value.paused.every(isString)
  );
}

function isStoredMessage(value: unknown): value is StoredMessage {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isStringOrNull(value.key) &&
    isSender(value.from) &&
    isStringOrNull(value.turnId) &&
    isStringOrNull(value.replyTo) &&
    (value.outcome === null || OUTCOMES.has(value.outcome)) &&
    isStringOrNull(value.outcomeReason) &&
    typeof value.cut === "boolean" &&
    isString(value.talkId) &&
    isStringOrNull(value.line) &&
    Number.isFinite(value.createdAt) &&
    Array.isArray(value.deliveries) &&
    value.deliveries.every(isStoredDelivery)
  );
}

function isStoredDelivery(value: unknown): value is StoredDelivery {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.to) &&
    Number.isFinite(value.order) &&
    STATUSES.has(value.status) &&
    isStringOrNull(value.turnId) &&
    isStringOrNull(value.reason)
  );
}

function isSender(value: unknown): value is Sender {
  return (
    isRecord(value) &&
    ((value.kind === "person" && isString(value.personId)) || (value.kind === "member" && isString(value.memberId)))
  );
}
