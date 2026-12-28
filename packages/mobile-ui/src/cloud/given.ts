// Parsing and naming for Manut's given-work line on phone and web (item 383c5):
// the API records a delegated request as a buddy message with empty text and `job: { kind, member, taskId? }`
// (`taskId` is present on authenticated chat routes and omitted on public `/shared/` copies). Each client formats
// the sentence in the person's language and renders it as a plain line, never as an empty reply bubble.

/** The job metadata carried by a given-work message (`apps/api/src/chat-store.ts` `KeptJob`, `chat-link-store.ts`). */
export interface MessageJob {
  readonly kind: string;
  readonly member: string;
  readonly taskId?: string;
}

const GIVEN_MEMBERS: Readonly<Record<string, string>> = {
  buddy: "Manut",
  manut: "Manut",
  nam: "Nam",
  pim: "Pim",
  ton: "Ton",
  kit: "Kit",
};

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

const shortText = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max;

/** Reads a message's `job` object field by field, returning undefined for anything missing or malformed. */
export function parseMessageJob(v: unknown): MessageJob | undefined {
  if (!isObj(v) || !shortText(v.kind, 100) || !shortText(v.member, 100)) return undefined;
  const taskId = shortText(v.taskId, 200) ? v.taskId : undefined;
  return taskId !== undefined ? { kind: v.kind, member: v.member, taskId } : { kind: v.kind, member: v.member };
}

/** True only when a buddy message carries a parsed `job` and no spoken text of its own (matching desktop `givenRow`). */
export function isGivenMessage<T extends { readonly from: "owner" | "buddy"; readonly text: string; readonly job?: MessageJob }>(
  message: T,
): message is T & { readonly from: "buddy"; readonly job: MessageJob } {
  return message.from === "buddy" && message.job !== undefined && message.text.trim() === "";
}

/** Display name for a member id referenced in `job.member`, guarded against prototype property lookup. */
export function givenMemberName(id: string): string {
  return Object.hasOwn(GIVEN_MEMBERS, id) ? GIVEN_MEMBERS[id]! : id;
}
