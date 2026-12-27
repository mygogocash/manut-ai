/// Versioned chat history entries (`HistoryEntryV1`, item 400): the one message contract the chat
/// screens read from both this computer (`chat_log.rs`) and the server (`apps/api/src/chat.ts`).
///
/// Follows the tolerant decoding rules of `coding.ts` with two strict invariants:
/// - Every record carries a version (`v: 1`), and readers refuse any other version rather than guess.
/// - Unknown `what.type` values (such as a job or approval added by a later slice) are preserved as
///   `HistoryUnknownWhat` so readers keep them intact and draw nothing for them, with no version bump.

import { type Fields, compact, isObject, readCase, readInt, readString, readValue } from "./coding";

export const HISTORY_VERSION = 1 as const;

export const HISTORY_PLACES = ["computer", "web", "phone", "cloud"] as const;
export type HistoryPlace = (typeof HISTORY_PLACES)[number];

export const HISTORY_ENDED = ["whole", "cut", "failed"] as const;
export type HistoryEnded = (typeof HISTORY_ENDED)[number];

export const HISTORY_ROADS = ["own_key", "manut", "coding_agent", "this_computer"] as const;
export type HistoryRoad = (typeof HISTORY_ROADS)[number];

export type HistoryBy =
  | { readonly kind: "owner" }
  | { readonly kind: "helper"; readonly id: string }
  | { readonly kind: "member"; readonly id: string };

export interface HistoryModel {
  readonly road: HistoryRoad;
  readonly maker: string;
  readonly name: string;
}

export interface HistoryMessageWhat {
  readonly type: "message";
  readonly text: string;
  readonly ended?: HistoryEnded;
}

/// Persisted omission marker: names entry ids that remain visible in the chat for the person
/// but must never be sent to a model as context (ids only, never message text).
export interface HistoryOmitWhat {
  readonly type: "omit";
  readonly ids: readonly string[];
}

/// An entry payload whose `type` this build does not know (for example a job or approval from a
/// later slice). Kept verbatim in `raw` so a reader preserves it and draws nothing for it.
export interface HistoryUnknownWhat {
  readonly type: string;
  readonly unknown: true;
  readonly raw: Fields;
}

export type HistoryWhat = HistoryMessageWhat | HistoryOmitWhat | HistoryUnknownWhat;

export interface HistoryEntryV1 {
  readonly v: 1;
  /** Made once, where the entry is written. The same entry keeps it everywhere. */
  readonly id: string;
  readonly chat: string;
  /** Its number in the chat: 1, 2, 3. */
  readonly seq: number;
  /** Milliseconds since 1970. */
  readonly at: number;
  readonly place: HistoryPlace;
  readonly by: HistoryBy;
  readonly what: HistoryWhat;
  /** Only on an answer. */
  readonly model?: HistoryModel;
}

export type HistoryMessageEntryV1 = HistoryEntryV1 & { readonly what: HistoryMessageWhat };
export type HistoryOmitEntryV1 = HistoryEntryV1 & { readonly what: HistoryOmitWhat };

export function isHistoryMessage(entry: HistoryEntryV1): entry is HistoryMessageEntryV1 {
  return entry.what.type === "message" && !("unknown" in entry.what);
}

export function isHistoryOmit(entry: HistoryEntryV1): entry is HistoryOmitEntryV1 {
  return entry.what.type === "omit" && !("unknown" in entry.what);
}

export function isHistoryUnknownWhat(what: HistoryWhat): what is HistoryUnknownWhat {
  return "unknown" in what && what.unknown === true;
}

/// Reads the version number of a candidate history entry, if present and an integer.
export function historyEntryVersion(json: unknown): number | undefined {
  return isObject(json) ? readInt(json, "v") : undefined;
}

function readNonEmpty(fields: Fields, key: string): string | undefined {
  const value = readString(fields, key);
  return value !== undefined && value.length > 0 ? value : undefined;
}

function decodeBy(value: unknown): HistoryBy | undefined {
  if (!isObject(value)) return undefined;
  const kind = readString(value, "kind");
  if (kind === "owner") return { kind: "owner" };
  if (kind === "helper") {
    const id = readNonEmpty(value, "id");
    return id === undefined ? undefined : { kind: "helper", id };
  }
  if (kind === "member") {
    const id = readNonEmpty(value, "id");
    return id === undefined ? undefined : { kind: "member", id };
  }
  return undefined;
}

function decodeModel(value: unknown): HistoryModel | undefined {
  if (!isObject(value)) return undefined;
  const road = readCase(value, "road", HISTORY_ROADS);
  const maker = readNonEmpty(value, "maker");
  const name = readNonEmpty(value, "name");
  if (road === undefined || maker === undefined || name === undefined) return undefined;
  return { road, maker, name };
}

function decodeWhat(value: unknown): HistoryWhat | undefined {
  if (!isObject(value)) return undefined;
  const type = readNonEmpty(value, "type");
  if (type === undefined) return undefined;
  if (type === "message") {
    const text = readString(value, "text");
    if (text === undefined) return undefined;
    // Unknown optional `ended` values are dropped tolerantly so a newer ending label never hides text.
    const ended = readCase(value, "ended", HISTORY_ENDED);
    return compact({ type: "message" as const, text, ended });
  }
  if (type === "omit") {
    const rawIds = readValue(value, "ids");
    if (!Array.isArray(rawIds) || rawIds.length === 0) return undefined;
    const ids: string[] = [];
    for (const item of rawIds as unknown[]) {
      if (typeof item !== "string" || item.length === 0) return undefined;
      ids.push(item);
    }
    return { type: "omit" as const, ids };
  }
  return { type, unknown: true, raw: value };
}

/// Decodes one `HistoryEntryV1` from parsed JSON.
/// Returns `undefined` for non-objects, any version other than `1`, or missing/invalid required fields.
/// Unknown `what.type` entries are kept as `HistoryUnknownWhat` so readers draw nothing for them.
export function decodeHistoryEntry(json: unknown): HistoryEntryV1 | undefined {
  if (!isObject(json)) return undefined;
  if (readInt(json, "v") !== HISTORY_VERSION) return undefined;
  const id = readNonEmpty(json, "id");
  const chat = readNonEmpty(json, "chat");
  const seq = readInt(json, "seq");
  const at = readInt(json, "at");
  const place = readCase(json, "place", HISTORY_PLACES);
  const by = decodeBy(readValue(json, "by"));
  const what = decodeWhat(readValue(json, "what"));
  if (
    id === undefined ||
    chat === undefined ||
    seq === undefined ||
    seq < 1 ||
    at === undefined ||
    at < 0 ||
    place === undefined ||
    by === undefined ||
    what === undefined
  ) {
    return undefined;
  }
  // `model` belongs only on an answer (written by a member); malformed or misplaced `model` is omitted tolerantly.
  const model = by.kind === "member" ? decodeModel(readValue(json, "model")) : undefined;
  return compact({
    v: HISTORY_VERSION,
    id,
    chat,
    seq,
    at,
    place,
    by,
    what,
    model,
  });
}

/// Decodes a list of `HistoryEntryV1` strictly: returns `undefined` if `json` is not an array or if
/// any element fails validation (including a newer `v` > 1), so a partial or unsupported page is
/// never mistaken for a complete chat.
export function decodeHistoryEntries(json: unknown): HistoryEntryV1[] | undefined {
  if (!Array.isArray(json)) return undefined;
  const out: HistoryEntryV1[] = [];
  for (const item of json as unknown[]) {
    const decoded = decodeHistoryEntry(item);
    if (decoded === undefined) return undefined;
    out.push(decoded);
  }
  return out;
}

/// Encodes a `HistoryEntryV1` back to its wire JSON object (unwrapping `HistoryUnknownWhat.raw`).
export function encodeHistoryEntry(entry: HistoryEntryV1): Record<string, unknown> {
  const what = isHistoryUnknownWhat(entry.what) ? { ...entry.what.raw, type: entry.what.type } : entry.what;
  return compact({
    v: entry.v,
    id: entry.id,
    chat: entry.chat,
    seq: entry.seq,
    at: entry.at,
    place: entry.place,
    by: entry.by,
    what,
    model: entry.by.kind === "member" ? entry.model : undefined,
  });
}
