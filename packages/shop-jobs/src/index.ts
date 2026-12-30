/// Pure types and functions over the shop-jobs register (`SHOP_JOBS`): parsing job inputs, checking start surfaces,
/// reading icons, and constructing/validating versioned `JobSheetV1` records.
///
/// Data and pure functions only: no I/O, no member names, and no copy of the audit log's actor list (callers pass the audit
/// log's own actor-kind predicate to `parseJobSheet`).

import { DEFAULT_ROSTER, type Capability, type Member, type Roster } from "@manut/member-grants";
import {
  CUSTOM_JOB_CAPABILITY_IDS,
  CUSTOM_JOB_MATCH_ORDER,
  CUSTOM_JOB_SEEDS,
  JOB_ICON_KINDS,
  JOB_INPUT_SHAPES,
  JOB_LABEL_IDS,
  JOB_MAKES,
  JOB_PLACES,
  JOB_START_SOURCES,
  MAX_CAP_SATANG,
  MAX_MAY,
  MAX_MESSAGE_ID,
  MAX_TOPIC,
  SHOP_JOBS,
  type CustomJobSeed,
  type JobDefinition,
  type JobIcon,
  type JobInputShape,
  type JobLabelId,
  type JobMakes,
  type JobPlace,
  type JobRegister,
  type JobStartFrom,
} from "./register";

export {
  CUSTOM_JOB_CAPABILITY_IDS,
  CUSTOM_JOB_MATCH_ORDER,
  CUSTOM_JOB_SEEDS,
  JOB_ICON_KINDS,
  JOB_INPUT_SHAPES,
  JOB_LABEL_IDS,
  JOB_MAKES,
  JOB_PLACES,
  JOB_START_SOURCES,
  MAX_CAP_SATANG,
  MAX_MAY,
  MAX_MESSAGE_ID,
  MAX_TOPIC,
  SHOP_JOBS,
  type CustomJobSeed,
  type JobDefinition,
  type JobIcon,
  type JobInputShape,
  type JobLabelId,
  type JobMakes,
  type JobPlace,
  type JobRegister,
  type JobStartFrom,
};

export type JobKindOf<R extends JobRegister = typeof SHOP_JOBS> = keyof R & string;
export type JobKind = JobKindOf;

/// Kinds that may be started from a chat (`"chat"` in `startedFrom`). Derived from the register so `books_sheet` cannot
/// enter the chat list by mistake and a new chat-startable kind joins it automatically.
export type ChatJobKindOf<R extends JobRegister = typeof SHOP_JOBS> = {
  [K in keyof R & string]: "chat" extends R[K]["startedFrom"][number] ? K : never;
}[keyof R & string];
export type ChatJobKind = ChatJobKindOf;

/// The input payload shape for each `JobInputShape`, without `kind`.
export type JobInputByShape = {
  messageId: { messageId: string };
  topic: { topic: string };
  month: { month: string };
  none: Record<string, never>;
};

export type JobInputFor<K extends JobKind = JobKind> = JobInputByShape[(typeof SHOP_JOBS)[K]["input"]];
export type JobInput = JobInputByShape[JobInputShape];

/// A validated job specification (`{ kind, ...input }`), derived directly from the register.
export type JobSpecOf<R extends JobRegister = typeof SHOP_JOBS> = {
  [K in keyof R & string]: R[K]["input"] extends "none"
    ? { kind: K }
    : { kind: K } & JobInputByShape[R[K]["input"]];
}[keyof R & string];
export type JobSpec = JobSpecOf;

/// Versioned job sheet kept on every task created by the worker runner.
///
/// `AskedBy` is parameterized so callers bind it to the audit log's own `AuditActor["kind"]` instead of keeping a second
/// list of actor kinds in this package. Readers refuse any version other than `1` rather than guessing.
export interface JobSheetV1<AskedBy extends string = string, R extends JobRegister = typeof SHOP_JOBS> {
  v: 1;
  kind: JobKindOf<R>;
  input: JobInputByShape[R[JobKindOf<R>]["input"]];
  makes: JobMakes;
  may: string[];
  capSatang: number | null;
  place: JobPlace;
  askedBy: AskedBy;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const PLACES: ReadonlySet<string> = new Set(JOB_PLACES);
const SHEET_KEYS = ["v", "kind", "input", "makes", "may", "capSatang", "place", "askedBy"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const present = Object.keys(value);
  return present.length === keys.length && present.every((key) => keys.includes(key));
}

/// Every capability id declared on `roster` (by default `@manut/member-grants`'s `DEFAULT_ROSTER`).
export function knownCapabilities(roster: Roster = DEFAULT_ROSTER): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const member of roster) {
    for (const capability of member.capabilities) ids.add(capability.id);
  }
  return ids;
}

/// Whether `value` is a `YYYY-MM` calendar month (01..12).
export function isJobMonth(value: unknown): value is string {
  return typeof value === "string" && MONTH.test(value);
}

/// Whether `words` still has visible characters once control characters and runs of whitespace are stripped, matching the
/// name rule used by Library items (`madeNameOf` in `apps/api/src/made-jobs.ts`).
export function hasVisibleTopic(words: string): boolean {
  // oxlint-disable-next-line no-control-regex -- control characters are stripped so a topic with only controls is refused.
  return words.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\s]+/g, " ").trim().length > 0;
}

/// All registered job kinds, in register order.
export function jobKindsOf<R extends JobRegister = typeof SHOP_JOBS>(register?: R): readonly JobKindOf<R>[] {
  const reg = (register ?? SHOP_JOBS) as JobRegister;
  return Object.keys(reg);
}

/// Whether `value` is a registered job kind on `register` (own property only, never `Object.prototype`).
export function isJobKind<R extends JobRegister = typeof SHOP_JOBS>(
  value: unknown,
  register?: R,
): value is JobKindOf<R> {
  const reg = (register ?? SHOP_JOBS) as JobRegister;
  return typeof value === "string" && Object.hasOwn(reg, value);
}

/// Whether `kind` may be started from `source`.
export function canStartFrom<R extends JobRegister = typeof SHOP_JOBS>(
  kind: NoInfer<JobKindOf<R>>,
  source: JobStartFrom,
  register?: R,
): boolean {
  const reg = (register ?? SHOP_JOBS) as JobRegister;
  const row = reg[kind];
  return row !== undefined && row.startedFrom.includes(source);
}

/// Whether `kind` may be started from a chat.
export function canStartFromChat<R extends JobRegister = typeof SHOP_JOBS>(
  kind: NoInfer<JobKindOf<R>>,
  register?: R,
): kind is ChatJobKindOf<R> {
  return canStartFrom(kind, "chat", register);
}

/// All job kinds in `register` that may be started from a chat, in register order.
export function chatJobKindsOf<R extends JobRegister = typeof SHOP_JOBS>(
  register?: R,
): readonly ChatJobKindOf<R>[] {
  return jobKindsOf(register).filter((kind): kind is ChatJobKindOf<R> => canStartFromChat(kind, register));
}

/// Activity icon map derived from `register`.
export function jobIconsOf<R extends JobRegister = typeof SHOP_JOBS>(
  register?: R,
): Readonly<Record<JobKindOf<R>, JobIcon>> {
  const reg = (register ?? SHOP_JOBS) as JobRegister;
  const map: Record<string, JobIcon> = {};
  for (const kind of jobKindsOf(register)) map[kind] = reg[kind]!.icon;
  return map as Readonly<Record<JobKindOf<R>, JobIcon>>;
}

export const JOB_KINDS: readonly JobKind[] = Object.freeze(jobKindsOf(SHOP_JOBS));
export const CHAT_JOB_KINDS: readonly ChatJobKind[] = Object.freeze(chatJobKindsOf(SHOP_JOBS));
export const JOB_ICONS: Readonly<Record<JobKind, JobIcon>> = Object.freeze(jobIconsOf(SHOP_JOBS));

/// Validates and normalizes the input object for `shape` (without `kind`), returning null for any unknown, missing, or
/// out-of-range field.
export function parseJobInput<S extends JobInputShape>(shape: S, value: unknown): JobInputByShape[S] | null {
  if (!isRecord(value)) return null;
  switch (shape) {
    case "messageId": {
      if (!hasExactKeys(value, ["messageId"])) return null;
      const { messageId } = value;
      if (typeof messageId !== "string" || messageId.length === 0 || messageId.length > MAX_MESSAGE_ID) return null;
      return { messageId } as JobInputByShape[S];
    }
    case "topic": {
      if (!hasExactKeys(value, ["topic"])) return null;
      const topic = typeof value.topic === "string" ? value.topic.trim() : "";
      if (topic.length === 0 || [...topic].length > MAX_TOPIC || !hasVisibleTopic(topic)) return null;
      return { topic } as JobInputByShape[S];
    }
    case "month": {
      if (!hasExactKeys(value, ["month"]) || !isJobMonth(value.month)) return null;
      return { month: value.month } as JobInputByShape[S];
    }
    case "none": {
      return hasExactKeys(value, []) ? ({} as JobInputByShape[S]) : null;
    }
  }
}

/// Parses a job specification (`{ kind, ...input }`) against `register`, returning null for any unknown kind, extra field,
/// or invalid input.
export function parseJob<R extends JobRegister = typeof SHOP_JOBS>(
  value: unknown,
  register?: R,
): JobSpecOf<R> | null {
  const reg = (register ?? SHOP_JOBS) as JobRegister;
  if (!isRecord(value) || !isJobKind(value.kind, register)) return null;
  const { kind, ...rest } = value;
  const row = reg[kind];
  if (!row) return null;
  const input = parseJobInput(row.input, rest);
  if (!input) return null;
  return { kind, ...input } as JobSpecOf<R>;
}

/// Extracts a clean copy of a validated job's input fields (without `kind`).
export function jobInputOf<R extends JobRegister = typeof SHOP_JOBS>(
  job: NoInfer<JobSpecOf<R>>,
  register?: R,
): JobInputByShape[R[JobKindOf<R>]["input"]] {
  const reg = (register ?? SHOP_JOBS) as JobRegister;
  const row = reg[job.kind];
  if (!row) throw new Error(`unknown job kind: ${job.kind}`);
  switch (row.input) {
    case "messageId":
      return { messageId: (job as { messageId: string }).messageId } as JobInputByShape[R[JobKindOf<R>]["input"]];
    case "topic":
      return { topic: (job as { topic: string }).topic } as JobInputByShape[R[JobKindOf<R>]["input"]];
    case "month":
      return { month: (job as { month: string }).month } as JobInputByShape[R[JobKindOf<R>]["input"]];
    case "none":
      return {} as JobInputByShape[R[JobKindOf<R>]["input"]];
  }
}

/// Builds a non-reply chat job from the owner's words using the register's input shape (`"none"` vs `"topic"`), returning
/// null if the kind does not accept chat words (for example `"messageId"` or `"month"`, or a kind not startable from chat).
export function chatJobFromWords<R extends JobRegister = typeof SHOP_JOBS>(
  kind: NoInfer<ChatJobKindOf<R>>,
  words: string,
  register?: R,
): JobSpecOf<R> | null {
  const reg = (register ?? SHOP_JOBS) as JobRegister;
  if (!canStartFromChat(kind, register)) return null;
  const row = reg[kind];
  if (!row) return null;
  if (row.input === "none") return parseJob({ kind }, register);
  if (row.input === "topic") return parseJob({ kind, topic: words }, register);
  return null;
}

function isValidCapSatang(value: unknown): value is number | null {
  if (value === null) return true;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_CAP_SATANG;
}

/// Builds a versioned `JobSheetV1` for a validated job, binding its capability from `register` (checked against `roster`)
/// and its starter kind from the audit log. Throws if the job, capability, or cap is invalid so an unvalidated sheet is
/// never written to storage.
export function makeJobSheet<AskedBy extends string, R extends JobRegister = typeof SHOP_JOBS>(
  job: NoInfer<JobSpecOf<R>>,
  options: { askedBy: AskedBy; capSatang?: number | null },
  register?: R,
  roster: Roster = DEFAULT_ROSTER,
): JobSheetV1<AskedBy, R> {
  const reg = (register ?? SHOP_JOBS) as JobRegister;
  const parsed = parseJob(job, register);
  if (!parsed) throw new Error("invalid job for sheet");
  const row = reg[parsed.kind];
  if (!row) throw new Error(`unknown job kind: ${parsed.kind}`);
  if (!knownCapabilities(roster).has(row.capability)) {
    throw new Error(`unknown capability on register: ${row.capability}`);
  }
  const capSatang = options.capSatang === undefined ? null : options.capSatang;
  if (!isValidCapSatang(capSatang)) {
    throw new Error("capSatang must be null or a non-negative integer within bounds");
  }
  return {
    v: 1,
    kind: parsed.kind,
    input: jobInputOf(parsed, register),
    makes: row.makes,
    may: [row.capability],
    capSatang,
    place: row.place,
    askedBy: options.askedBy,
  };
}

/// Validates and decodes a stored `JobSheetV1`. Fails closed (returns null) for any newer or unknown version, extra key,
/// unknown kind, mismatched input or output form, unknown or missing capability, non-integer satang cap, unknown place, or
/// actor kind refused by `isAskedBy`.
export function parseJobSheet<AskedBy extends string, R extends JobRegister = typeof SHOP_JOBS>(
  raw: unknown,
  isAskedBy: (value: unknown) => value is AskedBy,
  options: { register?: R; roster?: Roster } = {},
): JobSheetV1<AskedBy, R> | null {
  const register = (options.register ?? SHOP_JOBS) as JobRegister;
  const roster = options.roster ?? DEFAULT_ROSTER;
  if (!isRecord(raw) || !hasExactKeys(raw, SHEET_KEYS)) return null;
  // Refuse every version other than 1 rather than guessing how a newer schema is shaped.
  if (raw.v !== 1) return null;
  if (!isJobKind(raw.kind, options.register)) return null;
  const row = register[raw.kind];
  if (!row) return null;
  const input = parseJobInput(row.input, raw.input);
  if (!input) return null;
  if (raw.makes !== row.makes) return null;
  // Require `may` to match the job's single registered capability exactly so a sheet can never widen powers to other
  // capabilities on the roster, and verify the capability exists in `@manut/member-grants`.
  if (!Array.isArray(raw.may) || raw.may.length !== 1 || raw.may[0] !== row.capability) return null;
  const caps = knownCapabilities(roster);
  if (!caps.has(row.capability)) return null;
  if (!isValidCapSatang(raw.capSatang)) return null;
  if (raw.place !== row.place || !PLACES.has(row.place)) return null;
  if (!isAskedBy(raw.askedBy)) return null;
  return {
    v: 1,
    kind: raw.kind,
    input: input as JobInputByShape[R[JobKindOf<R>]["input"]],
    makes: row.makes,
    may: [row.capability],
    capSatang: raw.capSatang,
    place: row.place,
    askedBy: raw.askedBy,
  };
}

// ---------------------------------------------------------------------------
// Custom (workspace-created) team members grounded in chat-startable register jobs (item 386b)
// ---------------------------------------------------------------------------

/// The real worker job kinds a custom member may be assigned today (derived from chat-startable register entries).
export const CUSTOM_MEMBER_JOB_KINDS: readonly ChatJobKind[] = CHAT_JOB_KINDS;
export type CustomMemberJobKind = ChatJobKind;

export function isCustomMemberJobKind(value: unknown): value is CustomMemberJobKind {
  return isJobKind(value) && canStartFromChat(value);
}

/// Short label suffix for `kind` from `JOB_LABEL_IDS`, or null when `kind` has no registered label suffix.
export function jobLabelIdFor(kind: string): JobLabelId | null {
  if (!Object.hasOwn(JOB_LABEL_IDS, kind)) return null;
  return (JOB_LABEL_IDS as Readonly<Record<string, JobLabelId>>)[kind] ?? null;
}

/// Canonical sentence-matching seed for `kind`, or undefined when none is registered.
export function customJobSeedFor(kind: string): CustomJobSeed | undefined {
  if (!Object.hasOwn(CUSTOM_JOB_SEEDS, kind)) return undefined;
  return CUSTOM_JOB_SEEDS[kind];
}

/// Ordered chat-startable job kinds used when matching a one-sentence owner request.
export function customJobMatchOrder(): readonly CustomMemberJobKind[] {
  const ordered: CustomMemberJobKind[] = [];
  const seen = new Set<string>();
  for (const kind of CUSTOM_JOB_MATCH_ORDER) {
    if (isCustomMemberJobKind(kind) && !seen.has(kind)) {
      seen.add(kind);
      ordered.push(kind);
    }
  }
  for (const kind of CUSTOM_MEMBER_JOB_KINDS) {
    if (!seen.has(kind)) {
      seen.add(kind);
      ordered.push(kind);
    }
  }
  return ordered;
}

const ROSTER_CAP_BY_ID: ReadonlyMap<string, Capability> = new Map(
  DEFAULT_ROSTER.flatMap((member) => member.capabilities.map((cap) => [cap.id, cap] as const)),
);

function pickRosterCaps(ids: readonly string[]): readonly Capability[] {
  return Object.freeze(
    ids.map((id) => {
      const cap = ROSTER_CAP_BY_ID.get(id);
      if (!cap) throw new Error(`missing capability in DEFAULT_ROSTER: ${id}`);
      return Object.freeze({ ...cap });
    }),
  );
}

const CUSTOM_CAPABILITIES_CACHE = new Map<string, readonly Capability[]>();

/// Least-privilege capabilities for a custom member that runs `kind`, lifted 1:1 from `DEFAULT_ROSTER`.
export function capabilitiesForJobKind(kind: CustomMemberJobKind): readonly Capability[] {
  const cached = CUSTOM_CAPABILITIES_CACHE.get(kind);
  if (cached) return cached;
  const ids = Object.hasOwn(CUSTOM_JOB_CAPABILITY_IDS, kind)
    ? CUSTOM_JOB_CAPABILITY_IDS[kind]!
    : [SHOP_JOBS[kind].capability];
  const resolved = pickRosterCaps(ids);
  CUSTOM_CAPABILITIES_CACHE.set(kind, resolved);
  return resolved;
}

/// Write capability ids for `kind` (the subset that offers strictly `["ask", "never"]` controls).
export function writeCapabilityIdsForJobKind(kind: CustomMemberJobKind): readonly string[] {
  return capabilitiesForJobKind(kind)
    .filter((c) => c.access === "write")
    .map((c) => c.id);
}

/// Primary capability id checked when executing `kind`, directly from `SHOP_JOBS`.
export function primaryCapabilityForJobKind(kind: CustomMemberJobKind): string {
  return SHOP_JOBS[kind].capability;
}

export interface CustomRosterMemberInput {
  readonly id: string;
  readonly jobKind?: CustomMemberJobKind | null;
}

/// Whether a custom member profile declares a real job it can run (false for legacy talk-only characters).
export function canCustomMemberWork(
  member: { readonly jobKind?: unknown } | null | undefined,
): member is { readonly jobKind: CustomMemberJobKind } {
  return member !== null && member !== undefined && isCustomMemberJobKind(member.jobKind);
}

/// Builds a `Member` entry for a custom member. Talk-only members (no valid `jobKind`) receive `[]` capabilities.
export function rosterMemberForCustom(input: CustomRosterMemberInput): Member {
  return {
    id: input.id,
    capabilities: isCustomMemberJobKind(input.jobKind) ? capabilitiesForJobKind(input.jobKind) : [],
  };
}

/// Appends workspace-created custom members to `base` (`DEFAULT_ROSTER` by default). Refuses ID collisions with built-in
/// members or duplicate custom IDs so a custom entry can never shadow or widen a built-in member's roster record.
export function rosterWithCustomMembers(
  custom: readonly CustomRosterMemberInput[],
  base: Roster = DEFAULT_ROSTER,
): Roster {
  const seen = new Set(base.map((m) => m.id));
  const extended: Member[] = [...base];
  for (const entry of custom) {
    if (!entry || typeof entry.id !== "string" || entry.id === "" || seen.has(entry.id)) continue;
    seen.add(entry.id);
    extended.push(rosterMemberForCustom(entry));
  }
  return extended;
}
