/// Buddy's chat with the shop's owner (docs/connected-chat.md, A; docs/pilot-api.md, "Chat"), kept in the shop's
/// TenantObject (`t:${tenant}`) beside its other records, so the tenant export reads it and every tenant wipe removes it.
/// The routes, the model call and the masking are chat.ts's: this file only keeps threads and messages, counts the shop's
/// messages in the hour, and records each change.
///
/// What is kept, per shop:
///
/// - `chat-threads:<tenant>`: the shop's threads, newest first, at most MAX_THREADS. Each knows its title (the owner's
///   first words), when it was made and last written, how many messages it holds and the number of its next message.
/// - `chat-msg:<tenant>:<thread>:<number>`: one record per message, the owner's or Buddy's, numbered from 1 in each thread
///   and never reused. A thread is many keys rather than one record because a Durable Object keeps a value of at most a
///   couple of megabytes, and a thread can hold MAX_THREAD_MESSAGES messages of up to 8,000 characters.
/// - `chat-removal:<tenant>:<id>`: the exact removal approval, requesting owner and its single-use marker.
/// - `chat-hour:<tenant>`: when each of the last hour's messages was let through to the model gateway, at most
///   MESSAGES_PER_HOUR times.
/// - `chat-job-hour:<tenant>`: which presses of the last hour were let through to be read as a job (chat-jobs.ts, item 383a),
///   each by its id and its time, at most JOB_READS_PER_HOUR of them, and how one that started no job ended (item 383b), in codes
///   (`JobEnd`), so a second delivery of it is told the same, and Manut is told why when the words then come as a message (item
///   383c2). Nothing of the words or of a customer is kept there.
/// - `chat-job-line:<tenant>:<task>`: for each job a press started, where in the chat its line is (`JobLine`; item 383c1, below).
///
/// Full is refused, never trimmed. A shop with MAX_THREADS threads is refused a new one (409 `threads_full`), a thread that
/// cannot take two more messages is refused the next (409 `thread_full`), and so is every task thread once all of them together
/// hold MAX_TASK_MESSAGES (409 `chats_full`): nothing the owner said is ever dropped to make room, because deleting a
/// conversation is the owner's to do (and the export promises what was said is kept until then). The owner deletes a thread, or
/// starts a new one.
///
/// The companion (item 342a, docs/decisions/342a-companion-thread.md). One conversation with Manut is the shop's for life: a
/// message whose `thread` is `"companion"` (or names any of its segments) goes to it. It is kept as segments, each an
/// ordinary thread record marked `companion: true` with its `segment` number and, after the first, `continues` naming the
/// segment before it. When the live segment (the highest number) cannot take the next two messages, or the next file, the
/// exchange is kept in a new segment instead, made in the same transaction as the write: so it is made at the commit,
/// where two messages arriving at the boundary are put one after the other, and never at the admit, where both would see
/// the old segment's room. Earlier segments are not written while a later one is live, are never trimmed, and go only through the removal
/// approval. They do not count toward MAX_THREADS; they have their own cap, MAX_COMPANION_SEGMENTS, and past it the next
/// message is refused (409 `companion_full`) as a full thread is. The model's history crosses the boundary: a segment with
/// fewer than HISTORY_READ messages is given the rest from the segment it continues.
///
/// Atomicity. As in memory-store.ts, each change runs in `transactionSync` with the synchronous KV API, so the checks, the
/// writes and the audit entry commit together and no other request runs in between. A message is let through (`admit`:
/// the thread is there and has room, and the hour has room, which is counted) before the model is called, and kept
/// (`commit`: both messages, the thread's record and the audit entry) only once the model has answered, so a refusal from
/// the gateway leaves nothing in the thread. The checks run again at the commit, since the owner may have deleted the
/// thread while Buddy answered.
///
/// What a message record keeps (item 102l-5). The owner's message is the owner's words alone, masked: Manut AI's own lines
/// are never inside them. Two optional fields say what else was true of the message. `sentOnFrom` is the title of the
/// conversation whose words, written by Buddy there, the owner sent on to this one (a reach card's Send there, or the brief
/// of a conversation a card started), so the model is given the mark after those words in this turn and in every later one
/// (`admit` hands it back with the history), and an export says where the words came from. `noted: true` says the message
/// went with a note from Manut AI to Buddy, and nothing of the note: it is given to the model for that one message and kept
/// nowhere. A thread's title is made from the words alone, so a conversation is named by what the owner wrote.
///
/// A job started from the chat (item 383c1, docs/decisions/383c1-kept-in-its-chat.md). When the app gives a request to the team
/// instead of to Buddy, the exchange is the owner's words and a message of Buddy's with no words at all and `job`: what kind of
/// job it is, whose, and its task. No model wrote that message and no text stands in for one: each app says it in the person's
/// language, the model reads a mark after the request instead (@manut/agent-prompts, `jobMark`), and a search finds nothing in it.
/// It is written once for each job (`keepJob`), by the record that says where: a press delivered again, however late and after
/// however many losses, is given the same two messages, and one whose chat the owner removed since is never written again.
///
/// A message the app started nothing for (item 383c2, docs/decisions/383c2-when-nothing-started.md). The words of a press that
/// started no job then come as a message, which names the press: `admit` looks up how it ended, for the model to be told, and an
/// owner's message with a reason the owner can do something about keeps it (`unstarted`), in codes. The model is told of it again in
/// later turns, and the next request in that chat may go on from it: `admitJobRead` hands the owner's words of such messages back
/// (`requestSoFar`), so an answer to Manut's question is read with what was asked for.
///
/// Pins and Seen (item 343, docs/decisions/343-attach-pins-seen.md). A task thread may carry `pinned: true`, which the owner
/// sets and clears (`/chat/pin`), so a chat pinned on one device is pinned on every device the owner signs in on; a companion
/// segment is never pinned, since the companion is always the Manut tab. An owner's message carries `seenAt`, the moment the
/// shop's object let it through to the model (`admit`), which the Worker hands to the commit. Only a message the model was
/// given has one: a message refused at the admit, or one whose call failed, is never kept, so it never has a `seenAt`, and a
/// message kept before this item has none, because no one recorded when it was let through.
///
/// What is never stored or logged. A message's words live only in its record and a thread's title in the thread's record;
/// the audit entries name the thread and the owner's message by their ids (audit-log.ts). chat.ts masks keys before any
/// text reaches here.
///
/// Only the Worker reaches these paths, and writes also need its `x-chat` header, the same defence in depth as
/// `x-memory` and `x-model`.

import { MAX_CHAT_FILE_BYTES } from "./chat-files";
import { isRequestKey } from "./model-meter";
import { MAX_IMAGE_EDGE_PX, MAX_PDF_PAGES, priceOf } from "./model-price";
import { OWNER_SESSION } from "./owner-session";
import { shopSessionWorks } from "./people-store";
import { chatRemoval } from "./removal-approval";
import { actorOr, auditPutSync, type AuditActor } from "./audit-log";
import { readJsonBody } from "./body";
import { isValidTenant } from "./companies";
import { JOB_TASK, keyPages, sortableId } from "./storage-ids";
// The two stores call each other's functions only when a request runs, never as they load, so the cycle is safe: a chat link
// copies a conversation (`threadSnapshot`), and deleting a conversation ends its links (`endThreadLinks`).
import { maskSecrets } from "@manut/mask-secrets";
import { endThreadLinks } from "./chat-link-store";
import { foldQuery, MAX_QUERY_CHARS, snippetOf } from "./search-match";
import { pilotShopKey } from "./shop-waits";

/// The most threads a shop keeps, and messages a thread keeps, the owner's and Buddy's both counted. Companion segments are
/// not among the MAX_THREADS, so a busy companion never blocks a new task chat. Each request to the team is a thread of its own,
/// so there is room for many (item 383c1; it was 50). They are listed in one record, read whole for each message, and a Durable
/// Object keeps a value of at most a couple of megabytes: 500 with the longest titles and every field set come to about 290 KB.
export const MAX_THREADS = 500;
export const MAX_THREAD_MESSAGES = 1_000;
/// The most messages all the task threads keep together, which is what 50 full ones held: more threads make no longer an export
/// (MAX_COMPANION_SEGMENTS says what that is bound by).
export const MAX_TASK_MESSAGES = 50_000;
/// The most companion segments a shop keeps: 10,000 messages. The arithmetic is in docs/decisions/342a-companion-thread.md;
/// the binding limit is the tenant export, which holds the whole chat in one Worker's memory. The cap keeps only a typical
/// companion's export (about 20 MB) inside that memory. It does not bound bytes: ten segments of the longest allowed
/// messages come to far more than 128 MB, and the export would then fail whole until the owner removes a segment. Streaming
/// the chat one thread at a time is the real fix and is not built yet, so do not read this cap as making the export safe.
export const MAX_COMPANION_SEGMENTS = 10;
/// What a message's `thread` says to go to the shop's companion rather than a task thread.
export const COMPANION = "companion";
/// The most messages a shop may send Buddy in any hour: the abuse limit. The gateway's monthly cap is the money limit.
export const MESSAGES_PER_HOUR = 60;
/// The most presses of Send a shop may have read as a job in any hour (chat-jobs.ts): an abuse limit too. It is counted apart
/// from the messages, since one press can be read as a job first and then go to Manut as a message.
export const JOB_READS_PER_HOUR = 60;
export const HOUR_MS = 60 * 60 * 1000;
/// The longest message the owner may send, in characters (code points, Thai counted as any other).
export const MAX_TEXT_CHARS = 8_000;
/// The longest answer of Buddy's kept. The call asks for at most 1,024 tokens, so a real answer is far shorter: this only
/// bounds the record.
export const MAX_ANSWER_CHARS = 32_000;
/// The messages `admit` hands back for the model's context, the newest. The prompt keeps as many of them as its limit allows.
const HISTORY_READ = 100;
/// The most of the owner's earlier messages that a request is read together with (item 383c2): one asked for and two answers.
export const MAX_BEFORE = 3;
/// A page of a thread's messages: the default and the most.
const PAGE_DEFAULT = 50;
export const PAGE_MAX = 200;
/// A thread's title: its first message's first words, on one line.
const TITLE_CHARS = 60;
/// The longest title the owner may give a chat thread by hand (item 366), in code points.
export const MAX_TITLE_CHARS = 80;
/// The longest title a model may write automatically for a chat thread (item 366), matching the initial first-words cap.
export const AUTO_TITLE_MAX_CHARS = TITLE_CHARS;
/// How long an in-flight auto-title claim prevents a second concurrent or retried model call on the same thread (60s).
export const TITLE_CLAIM_TTL_MS = 60_000;
/// Control characters and Unicode line or paragraph separators refused in a chat title, so every title stays on one line.
export const TITLE_REFUSED = /[\p{Cc}\p{Zl}\p{Zp}]/u;
/// Invisible formatting marks (zero-width spaces, direction overrides, BOM, soft hyphen, tag chars) stripped from model titles.
function stripInvisibleTitleMarks(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    const hidden =
      cp === 0x00ad || cp === 0x034f || cp === 0x061c || cp === 0x180e ||
      (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2060 && cp <= 0x2064) || (cp >= 0x2066 && cp <= 0x206f) ||
      cp === 0xfeff || (cp >= 0xfff9 && cp <= 0xfffb) || (cp >= 0xe0000 && cp <= 0xe007f);
    if (!hidden) out += ch;
  }
  return out;
}
/// The longest title of a conversation that a message names as the one its words were sent on from, in characters (code points).
export const MAX_FROM_CHARS = 120;
/// What such a title never holds, so the line that names it in the model's request can neither end nor split: any control
/// character (every line break among them, and the C1 controls), a line or paragraph separator, and the double quote that
/// would end the mark's own.
const FROM_REFUSED = /[\p{Cc}\p{Zl}\p{Zp}"]/u;
/// The longest text file the owner may attach to one message, in characters (code points), and the longest name of one
/// (item 238d, docs/connected-writes.md, 3). A file is material for Manut to read, kept with the owner's message.
export const MAX_FILE_CHARS = 20_000;
export const MAX_FILE_NAME_CHARS = 120;
/// The most files one conversation keeps. The eleventh is refused (409 `files_full`): the owner starts a new conversation.
export const MAX_THREAD_FILES = 10;
/// The most files all task threads keep together (companion segments not counted), preserving the pre-383c1 ceiling
/// (`50 * 10`) after MAX_THREADS rose to 500.
export const MAX_TASK_FILES = 500;
/// The most UTF-8 bytes of kept text files across all task threads together (16 MiB, companion segments not counted), so the
/// tenant export stays inside Cloudflare's 128 MiB Worker memory limit even under JSON serialization amplification.
export const MAX_TASK_FILE_BYTES = 16 * 1024 * 1024;
/// Maximum UTF-8 bytes one kept text file can take: MAX_FILE_CHARS code points at up to 4 UTF-8 bytes each.
export const MAX_TEXT_FILE_BYTES = MAX_FILE_CHARS * 4;
const utf8 = new TextEncoder();
const utf8Bytes = (text: string): number => utf8.encode(text).byteLength;
/// The owner's text as the Worker sends it, masked, is at most 8,000 characters, a file's name 120 and its words 20,000, and
/// Manut's answer at most MAX_ANSWER_CHARS: JSON can write a character as six bytes, so the four come to 360,720 bytes, and
/// this is room for them with the rest of the body. Only the Worker reaches these paths.
const MAX_BODY_BYTES = 384 * 1024;
/// Durable Object storage takes at most 128 keys per delete call.
const STORAGE_BATCH = 128;
const STOP_REASON = /^[a-z_]{1,32}$/;

/// A thread's id, as `sortableId` mints it.
export const THREAD_ID = /^cht-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/;
/// Whether `value` says where an exchange goes: a thread by its id, the companion, or null for a new thread.
export const isThreadTarget = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && (THREAD_ID.test(value) || value === COMPANION));
/// A message's id within its thread: `m` and its number.
export const MESSAGE_ID = /^m([1-9][0-9]{0,5})$/;

/// `files` is how many of the thread's messages came with a file, left out while there are none, and `fileBytes` is the
/// cumulative UTF-8 byte length of kept text files in the thread (0 for media-only threads; omitted before this field existed,
/// where `threadFileBytes` falls back conservatively). A companion segment says so (`companion`), its number from 1 (`segment`),
/// and the segment it continues, if any (`continues`), which may name one the owner has since removed. `titleCustom` marks a
/// title the owner set by hand (item 366) so an auto-generated title never replaces it; `titleGenerated` records that an
/// auto-generated title was already settled once.
export type ThreadRecord = { id: string; title: string; createdAt: number; updatedAt: number; count: number; next: number;
  files?: number; fileBytes?: number; companion?: true; segment?: number; continues?: string; pinned?: true;
  titleCustom?: true; titleGenerated?: true; titleClaim?: { nonce: string; until: number } };
/// A text file kept with the owner's message: its name and its words, both masked by the Worker.
export type KeptTextFile = { name: string; text: string };
/// A picture or a PDF the owner attached (item 238j3, `docs/buddy-files.md`, "Masking and storage"): its masked name, its kind,
/// how many bytes went to the model, and its measure. Never a byte of the file: those lived for the one call.
export type KeptMediaFile =
  | { name: string; kind: "image"; bytes: number; widthPx: number; heightPx: number }
  | { name: string; kind: "pdf"; bytes: number; pages: number };
export type KeptFile = KeptTextFile | KeptMediaFile;

export function isMediaFile(file: KeptFile): file is KeptMediaFile {
  return "kind" in file;
}
type MessageRecord = {
  id: string;
  from: "owner" | "buddy";
  text: string;
  at: number;
  stopReason?: string;
  /// A message of Buddy's only: the priced model id that produced it.
  model?: string;
  /// An owner's message only: the title of the conversation its words were sent on from.
  sentOnFrom?: string;
  /// An owner's message only: it went with Manut AI's note to Buddy (the note itself is not kept).
  noted?: true;
  /// An owner's message only: the text file the owner attached to it (item 238d).
  file?: KeptFile;
  /// An owner's message only: when the shop's object let it through to the model (item 343).
  seenAt?: number;
  /// A message of Buddy's that has no words and says the request before it was given to the team as a job (item 383c1).
  job?: KeptJob;
  /// An owner's message only: the app read it as a request for the team and started nothing for it, and why (item 383c2).
  unstarted?: Unstarted;
};
/// The job a request was given to the team as: its kind and whose it is, in the API's codes, and its task.
export type KeptJob = { kind: string; member: string; taskId: string };
/// Where the line about a job is: its thread, and the number of the owner's message it came from. The line is the message after.
type JobLine = { thread: string; n: number };

/// What a route answers for a thread and a message: ISO times, as the rest of the API answers them. A message read back names
/// its file and how many characters it has, not its words, so a page of a thread stays small; the export carries the words.
export type ThreadView = { id: string; title: string; createdAt: string; updatedAt: string; messageCount: number;
  companion?: true; segment?: number; continues?: string; pinned?: true; titleCustom?: true };
export type MessageView = {
  id: string;
  from: "owner" | "buddy";
  text: string;
  at: string;
  stopReason?: string;
  model?: string;
  sentOnFrom?: string;
  noted?: true;
  file?: { name: string; chars: number } | KeptMediaFile;
  seenAt?: string;
  job?: KeptJob;
  unstarted?: Unstarted;
};
/// A message as the tenant export carries it: as it is read back, but with a text file's words. A picture or a PDF is its
/// name and measure, as it is read back, since nothing more of it was kept.
type ExportedMessage = Omit<MessageView, "file"> & { file?: KeptFile };

/// Why no job could be told from what the owner wrote, with how many customers there were to choose from, and whether the words
/// went on with the request before them (item 383c2, `requestSoFar`).
export type Unstarted = { unclear: string; found?: number; before?: true };
/// How a press of Send that was read as a job ended when it started none (item 383b): why it could not be told, or the refusal, with
/// the status it was answered with, the switch it named and the job it was for.
export type JobEnd = Unstarted | { error: string; status: number; feature?: string; kind?: string };
/// A press recorded in `chat-job-hour`: bound to its normalized thread target (`COMPANION` or task thread id; omitted for a new
/// task chat, which matches `null`) and marked `used` once its `unstarted` reason has been committed to a chat message.
type JobPress = { id: string; at: number; target?: string; end?: JobEnd; used?: true };

const enc = encodeURIComponent;
const keys = {
  threads: (tenant: string) => `chat-threads:${enc(tenant)}`,
  hour: (tenant: string) => `chat-hour:${enc(tenant)}`,
  jobHour: (tenant: string) => `chat-job-hour:${enc(tenant)}`,
  jobRemaining: (tenant: string) => `chat-job-rem:${enc(tenant)}`,
  /// Every message of the shop, for the wipe.
  messages: (tenant: string) => `chat-msg:${enc(tenant)}:`,
  /// One thread's messages. The colon after the id keeps one thread's prefix from matching another's.
  thread: (tenant: string, id: string) => `chat-msg:${enc(tenant)}:${id}:`,
  /// The shop's choice of the model Buddy answers with (item 238i): one short string, kept beside the threads.
  model: (tenant: string) => `chat-model:${enc(tenant)}`,
  /// Every job's line, for the wipe, and one job's.
  jobLines: (tenant: string) => `chat-job-line:${enc(tenant)}:`,
  jobLine: (tenant: string, taskId: string) => `chat-job-line:${enc(tenant)}:${taskId}`,
  message: (tenant: string, id: string, n: number) => `chat-msg:${enc(tenant)}:${id}:${String(n).padStart(6, "0")}`,
};

function json(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return Response.json(data, { status, ...(headers ? { headers } : {}) });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

const iso = (ms: number) => new Date(ms).toISOString();

function threadView(thread: ThreadRecord): ThreadView {
  return { id: thread.id, title: thread.title, createdAt: iso(thread.createdAt), updatedAt: iso(thread.updatedAt),
    messageCount: thread.count,
    ...(thread.companion ? { companion: true as const, segment: thread.segment ?? 1 } : {}),
    ...(thread.continues !== undefined ? { continues: thread.continues } : {}),
    ...(thread.pinned === true ? { pinned: true as const } : {}),
    ...(thread.titleCustom === true ? { titleCustom: true as const } : {}) };
}

function messageView(message: MessageRecord): MessageView {
  return { id: message.id, from: message.from, text: message.text, at: iso(message.at),
    ...(message.stopReason !== undefined ? { stopReason: message.stopReason } : {}),
    ...(message.model !== undefined ? { model: message.model } : {}),
    ...(message.sentOnFrom !== undefined ? { sentOnFrom: message.sentOnFrom } : {}),
    ...(message.noted === true ? { noted: true as const } : {}),
    ...(message.file !== undefined ? { file: fileView(message.file) } : {}),
    ...(message.seenAt !== undefined ? { seenAt: iso(message.seenAt) } : {}),
    ...(message.job !== undefined ? { job: message.job } : {}),
    ...(message.unstarted !== undefined ? { unstarted: message.unstarted } : {}) };
}

/// A kept file as a message read back names it: a text file by its name and length, a picture or a PDF by all that was kept.
function fileView(file: KeptFile): { name: string; chars: number } | KeptMediaFile {
  return isMediaFile(file) ? keptMedia(file) : { name: file.name, chars: [...file.text].length };
}

/// A copy of a kept picture or PDF with exactly its own fields, so nothing else a record might hold is ever handed on.
function keptMedia(file: KeptMediaFile): KeptMediaFile {
  return file.kind === "pdf"
    ? { name: file.name, kind: "pdf", bytes: file.bytes, pages: file.pages }
    : { name: file.name, kind: "image", bytes: file.bytes, widthPx: file.widthPx, heightPx: file.heightPx };
}

function exportedMessage(message: MessageRecord): ExportedMessage {
  const { file: _file, ...view } = messageView(message);
  const file = message.file;
  if (file === undefined) return view;
  return { ...view, file: isMediaFile(file) ? keptMedia(file) : { name: file.name, text: file.text } };
}

/// Whether `title` can be kept as the conversation a message was sent on from: text of 1 to MAX_FROM_CHARS characters with
/// nothing to trim, on one line, with no double quote. The route trims, masks and cuts a title into this shape first.
export function isSentOnFrom(title: unknown): title is string {
  if (typeof title !== "string" || title !== title.trim()) return false;
  const length = [...title].length;
  return length >= 1 && length <= MAX_FROM_CHARS && !FROM_REFUSED.test(title);
}

/// Whether `name` can be kept as a file's name: the same shape as a title (MAX_FILE_NAME_CHARS is MAX_FROM_CHARS), since the
/// model's fence names it on one line between double quotes.
export function isFileName(name: unknown): name is string {
  return isSentOnFrom(name);
}

/// Whether `file` can be kept with a message: exactly `{ name, text }`, a name `isFileName` takes and words of 1 to
/// MAX_FILE_CHARS characters with something in them; or a picture's or a PDF's name and measure (`isKeptMediaFile`).
export function isKeptFile(file: unknown): file is KeptFile {
  if (isKeptMediaFile(file)) return true;
  if (!isRecord(file) || Object.keys(file).length !== 2 || !isFileName(file.name) || typeof file.text !== "string") return false;
  return file.text.trim() !== "" && [...file.text].length <= MAX_FILE_CHARS;
}

const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;

/// Whether `file` is a picture's or a PDF's record as the Worker sends it (item 238j3): exactly the name, the kind, the bytes
/// sent and the measure, each inside the limits the measuring holds. A record with any other field is refused, so a file's
/// bytes (`data`) can never be written here, whoever writes.
function isKeptMediaFile(file: unknown): file is KeptMediaFile {
  if (!isRecord(file) || !isFileName(file.name) || !isWhole(file.bytes, 1, MAX_CHAT_FILE_BYTES)) return false;
  const keys = Object.keys(file).sort().join(",");
  if (file.kind === "pdf") return keys === "bytes,kind,name,pages" && isWhole(file.pages, 1, MAX_PDF_PAGES);
  return file.kind === "image" && keys === "bytes,heightPx,kind,name,widthPx" &&
    isWhole(file.widthPx, 1, MAX_IMAGE_EDGE_PX) && isWhole(file.heightPx, 1, MAX_IMAGE_EDGE_PX);
}

/// Whether `title` can be kept as a chat thread's title: 1 to MAX_TITLE_CHARS code points once trimmed, nothing left to
/// trim, on one line with no control character.
export function isChatTitle(title: unknown): title is string {
  if (typeof title !== "string" || title !== title.trim()) return false;
  const length = [...title].length;
  return length >= 1 && length <= MAX_TITLE_CHARS && !TITLE_REFUSED.test(title);
}

/// Cleans a model-written short title to plain words on one line (mirroring `src-tauri/src/title_run.rs`'s `clean_title`):
/// strips invisible marks, control chars, Markdown images/links, HTML tags and bare URLs, removes surrounding quotes and a
/// trailing full stop, masks secrets before truncating, and cuts to `max` code points. Returns `""` when nothing remains.
export function cleanAutoTitle(raw: string, max = AUTO_TITLE_MAX_CHARS): string {
  const plainLine = (line: string): string => {
    let s = stripInvisibleTitleMarks(line)
      .replace(/[\p{Cc}\p{Zl}\p{Zp}\t]+/gu, " ")
      .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
      .replace(/!\[[^\]\n]*\]\([^)\n]*\)?/g, "")
      .replace(/!\[[^\]\n]*\](?:\[[^\]\n]*\])?/g, "")
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)?/g, "$1")
      .replace(/\[([^\]\n]*)\]\[[^\]\n]*\]/g, "$1")
      .replace(/<[A-Za-z][A-Za-z0-9+.-]*:[^>\s]*>/g, "")
      .replace(/<\/?[A-Za-z!?][^>\n]*>?/g, "")
      .replace(/(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:mailto|data|javascript|file|vbscript):|(?:^|[\s(])\/\/)[^\s<>()[\]]*/gi, " ");
    s = s.replace(/\s+/g, " ").trim();
    return s;
  };
  const first = raw.split(/\r?\n/).map(plainLine).find((l) => l.length > 0) ?? "";
  if (!first) return "";
  let t = first.replace(/^[#*\s]+/, "").replace(/\*+$/, "").trim();
  for (const [open, close] of [['"', '"'], ["'", "'"], ["“", "”"], ["「", "」"], ["`", "`"]] as const) {
    if ([...t].length > 1 && t.startsWith(open) && t.endsWith(close)) {
      t = t.slice(open.length, t.length - close.length).trim();
    }
  }
  t = t.replace(/[.。]+$/, "").trim();
  if (!t) return "";
  // Redact secrets before truncating so a cut can never leave half a secret behind.
  const masked = maskSecrets(t).replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  if (!masked) return "";
  const chars = [...masked];
  return chars.length <= max ? masked : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

/// A thread's title: the first words of the owner's first message, on one line without control chars, masked and cut at TITLE_CHARS.
function titleOf(text: string): string {
  const cleaned = maskSecrets(text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim());
  const line = [...(cleaned || "Chat")];
  return line.length <= TITLE_CHARS ? line.join("") : `${line.slice(0, TITLE_CHARS - 1).join("").trimEnd()}…`;
}

function readThreads(kv: SyncKvStorage, tenant: string): ThreadRecord[] {
  return kv.get<ThreadRecord[]>(keys.threads(tenant)) ?? [];
}

/// The shop's admissions still inside the hour before `nowMs`, oldest first.
function hourOf(kv: SyncKvStorage, tenant: string, nowMs: number): number[] {
  return (kv.get<number[]>(keys.hour(tenant)) ?? []).filter((at) => at > nowMs - HOUR_MS);
}

/// The shop's presses still inside the hour before `nowMs`, oldest first, each with how it ended when it started no job.
function jobHourOf(kv: SyncKvStorage, tenant: string, nowMs: number): JobPress[] {
  return (kv.get<JobPress[]>(keys.jobHour(tenant)) ?? []).filter((one) => one.at > nowMs - HOUR_MS);
}

/// The newest `count` messages of a thread, oldest first.
function lastMessages(kv: SyncKvStorage, tenant: string, id: string, count: number): MessageRecord[] {
  return [...kv.list<MessageRecord>({ prefix: keys.thread(tenant, id), reverse: true, limit: count })]
    .map(([, message]) => message).reverse();
}

/// The shop's companion segments, the live one (the highest number) first.
function companionSegments(threads: ThreadRecord[]): ThreadRecord[] {
  return threads.filter((one) => one.companion).sort((a, b) => (b.segment ?? 1) - (a.segment ?? 1));
}

/// Whether a thread can take one more exchange: two messages, and a file if one comes.
function hasRoom(thread: ThreadRecord, withFile: boolean): boolean {
  return thread.count + 2 <= MAX_THREAD_MESSAGES && (!withFile || (thread.files ?? 0) < MAX_THREAD_FILES);
}

type Answer = { status: number; body: unknown; headers?: Record<string, string> };
/// Where one exchange goes: an existing thread, or a new one (`thread: null`), a companion segment continuing `previous`
/// when `companion` is set. Or the refusal to give.
type Target = { thread: ThreadRecord | null; companion: boolean; previous: ThreadRecord | null } | { refused: Answer };

/// Stored UTF-8 bytes of kept text files in `thread`. A pre-existing thread that recorded `files > 0` without `fileBytes`
/// falls back conservatively to the worst-case 4 UTF-8 bytes per allowed character per file (`MAX_TEXT_FILE_BYTES`, fail closed,
/// zero migration).
function threadFileBytes(thread: ThreadRecord): number {
  if (thread.fileBytes !== undefined) return thread.fileBytes;
  const count = thread.files ?? 0;
  return count > 0 ? count * MAX_TEXT_FILE_BYTES : 0;
}

/// Normalized target for binding a `JobPress` to the conversation it was read in: `COMPANION` for any companion segment, the
/// task thread's id for an existing task thread, or `null` for a new task chat.
function pressTarget(target: Exclude<Target, { refused: Answer }>, id: string | null): string | null {
  return target.companion ? COMPANION : id;
}

/// Where the next exchange goes, from what the shop keeps now. `admit` and `commit` both ask, each in its own transaction,
/// so the commit decides again with whatever was written while Buddy answered: a companion segment another message filled
/// meanwhile is rolled over at this commit, not refused.
function targetOf(threads: ThreadRecord[], id: string | null, withFile: boolean, fileBytes = 0): Target {
  const named = id === null || id === COMPANION ? null : threads.find((one) => one.id === id) ?? null;
  if (id !== null && id !== COMPANION && !named) return { refused: { status: 404, body: { error: "thread_not_found" } } };
  if (id === COMPANION || named?.companion) {
    const segments = companionSegments(threads);
    const live = segments[0] ?? null;
    if (live && hasRoom(live, withFile)) return { thread: live, companion: true, previous: null };
    if (segments.length >= MAX_COMPANION_SEGMENTS) {
      return { refused: { status: 409, body: { error: "companion_full", maxSegments: MAX_COMPANION_SEGMENTS } } };
    }
    return { thread: null, companion: true, previous: live };
  }
  if (named && named.count + 2 > MAX_THREAD_MESSAGES) {
    return { refused: { status: 409, body: { error: "thread_full", maxMessages: MAX_THREAD_MESSAGES } } };
  }
  const tasks = threads.filter((one) => !one.companion);
  if (!named && tasks.length >= MAX_THREADS) {
    return { refused: { status: 409, body: { error: "threads_full", maxThreads: MAX_THREADS } } };
  }
  if (tasks.reduce((sum, one) => sum + one.count, 0) + 2 > MAX_TASK_MESSAGES) {
    return { refused: { status: 409, body: { error: "chats_full", maxMessages: MAX_TASK_MESSAGES } } };
  }
  if (withFile) {
    const taskFiles = tasks.reduce((sum, one) => sum + (one.files ?? 0), 0);
    const taskFileBytes = tasks.reduce((sum, one) => sum + threadFileBytes(one), 0);
    if (taskFiles + 1 > MAX_TASK_FILES || taskFileBytes + fileBytes > MAX_TASK_FILE_BYTES) {
      return { refused: { status: 409, body: { error: "chat_files_full", maxFiles: MAX_TASK_FILES, maxFileBytes: MAX_TASK_FILE_BYTES } } };
    }
    if (named && (named.files ?? 0) >= MAX_THREAD_FILES) {
      return { refused: { status: 409, body: { error: "files_full", maxFiles: MAX_THREAD_FILES } } };
    }
  }
  return { thread: named, companion: false, previous: null };
}

/// The newest `count` messages before the next exchange, oldest first: the thread's own, and, for a companion segment with fewer,
/// the rest from the segments it continues, walked back one at a time until the read is full or the chain ends. A segment
/// rolled over by its file cap holds as few as 20 messages, so one segment back is not always enough. A new segment's
/// history is its predecessor's, and the predecessors before that when the predecessor is short.
function historyOf(kv: SyncKvStorage, tenant: string, threads: ThreadRecord[], target: Exclude<Target, { refused: Answer }>,
  count: number): MessageRecord[] {
  let at: ThreadRecord | null = target.thread ?? target.previous;
  const messages: MessageRecord[] = [];
  // The chain is at most MAX_COMPANION_SEGMENTS long; the guard keeps a corrupt `continues` loop from spinning.
  for (let hops = 0; at && messages.length < count && hops <= MAX_COMPANION_SEGMENTS; hops += 1) {
    messages.unshift(...lastMessages(kv, tenant, at.id, count - messages.length));
    const next: string | undefined = at.continues;
    at = next === undefined ? null : threads.find((one) => one.id === next) ?? null;
  }
  return messages;
}

/// The shop's companion: its live segment, or null before the first message, and every earlier one, newest first.
function companionOf(kv: SyncKvStorage, tenant: string): { current: ThreadView | null; earlier: ThreadView[] } {
  const segments = companionSegments(readThreads(kv, tenant));
  return { current: segments[0] ? threadView(segments[0]) : null, earlier: segments.slice(1).map(threadView) };
}

/// The paths that let an exchange through or keep one, a message to Buddy's or a request to the team's.
const EXCHANGE_PATHS: ReadonlySet<string> = new Set(["/chat/admit", "/chat/commit", "/chat/jobs/admit", "/chat/jobs/keep"]);

/// `/chat/*` on a TenantObject:
/// - `GET /chat/threads?tenant=`: the shop's threads, newest first, companion segments marked;
/// - `GET /chat/companion?tenant=`: the companion's live segment and its earlier ones (`companionOf`); it makes nothing;
/// - `GET /chat/thread?tenant=&id=&before=&limit=`: one thread and a page of its messages, oldest first, the newest page
///   unless `before` names the message the page ends before, with the id to ask the next page before (`next`);
/// - `GET /chat/export?tenant=`: every thread with every message, for the tenant export;
/// - `GET /chat/model?tenant=` and `POST /chat/model` with `{ model }`: the shop's choice of Buddy's model (item 238i);
/// - `POST /chat/pin` with `{ thread, pinned }`: the owner's pin on a task thread (item 343);
/// - `POST /chat/jobs/admit` with `{ requestId, thread, nowMs }`, and `made: true` for a press that has its task: whether one more
///   press may be read as a job (item 383a), or how one that came before ended (`admitJobRead`);
/// - `POST /chat/jobs/end` with `{ requestId, end }`: keeps how a press ended that started no job, once (item 383b, `JobEnd`);
/// - `POST /chat/jobs/keep` with `{ requestId, thread, owner, job, nowMs }`: keeps a request the app gave to the team, once for
///   each job (item 383c1, `keepJob`): 201 when it is written, and 200 with the same two messages when it was there;
/// - `POST /chat/admit`, `POST /chat/commit` and the removal steps `/chat/removal`, `/chat/removal/decision`, `/chat/delete`,
///   the Worker's writes with its `x-chat` header. The last consumes an exact settled approval; there is no direct delete.
export async function chatTenantRoute(storage: DurableObjectStorage, request: Request, url: URL): Promise<Response> {
  if (request.method === "GET") {
    const tenant = url.searchParams.get("tenant") ?? "";
    if (!isValidTenant(tenant)) return json({ error: "invalid_request" }, 400);
    if (url.pathname === "/chat/threads") return json({ threads: readThreads(storage.kv, tenant).map(threadView) });
    if (url.pathname === "/chat/thread") return readThread(storage.kv, tenant, url);
    if (url.pathname === "/chat/companion") return json(companionOf(storage.kv, tenant));
    if (url.pathname === "/chat/export") return json(exportChat(storage.kv, tenant));
    if (url.pathname === "/chat/model") return json({ model: storage.kv.get<string>(keys.model(tenant)) ?? null });
    if (url.pathname === "/chat/jobs/remaining") {
      const requestId = url.searchParams.get("requestId") ?? "";
      const nowMs = Number(url.searchParams.get("nowMs") ?? NaN);
      if (!isRequestKey(requestId) || !isTime(nowMs)) return json({ error: "invalid_request" }, 400);
      const list = storage.kv.get<RemainingReplay[]>(keys.jobRemaining(tenant)) ?? [];
      const found = list.find((one) => one.id === requestId && one.at > nowMs - HOUR_MS) ?? null;
      return json({
        entry: found
          ? { remaining: found.remaining, ...(found.withBefore ? { withBefore: true as const } : {}) }
          : null,
      });
    }
    return json({ error: "not_found" }, 404);
  }
  if (request.headers.get("x-chat") !== "1") return json({ error: "forbidden" }, 403);
  if (request.method !== "POST") return json({ error: "not_found" }, 404);
  const parsed = await readJsonBody<unknown>(request, MAX_BODY_BYTES);
  if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
  const body = parsed.value;
  if (!isRecord(body) || !isValidTenant(body.tenant)) return json({ error: "invalid_request" }, 400);
  const tenant = body.tenant;
  const thread = body.thread ?? null;
  if (!isThreadTarget(thread)) return json({ error: "invalid_request" }, 400);
  // The companion is written to by an exchange only; a removal names a segment by its id.
  if (thread === COMPANION && !EXCHANGE_PATHS.has(url.pathname)) return json({ error: "invalid_request" }, 400);
  // The role was checked at ingress. Recheck the live owner session inside each removal transaction too, so an
  // unlink, sign-out or ownership transfer cannot race between that earlier read and the destructive write.
  const removalAction = (act: () => { status: number; body: unknown }) => storage.transactionSync(() => {
    if (body.owner !== OWNER_SESSION && (typeof body.ownerSessionHash !== "string" ||
        !shopSessionWorks(storage.kv, tenant, body.ownerSessionHash, Date.now()))) {
      return { status: 403, body: { error: "approval_owner_mismatch" } };
    }
    return act();
  });
  let answer: { status: number; body: unknown; headers?: Record<string, string> };
  switch (url.pathname) {
    case "/chat/search": {
      // A read, but a POST with the Worker's header, so the words asked for travel in a body and never in a URL.
      const limit = body.limit;
      if (typeof body.q !== "string" || foldQuery(body.q) === "" || [...body.q].length > MAX_QUERY_CHARS ||
          typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > SEARCH_MAX_HITS) {
        return json({ error: "invalid_request" }, 400);
      }
      return json(searchChat(storage.kv, tenant, foldQuery(body.q), limit, Date.now));
    }
    case "/chat/admit": {
      const { nowMs, press, fileBytes } = body;
      const withFile = body.withFile === true;
      if (!isTime(nowMs) || (body.withFile !== undefined && body.withFile !== true) ||
          (press !== undefined && !isRequestKey(press)) ||
          (fileBytes !== undefined && (!withFile || !isWhole(fileBytes, 0, MAX_TEXT_FILE_BYTES)))) {
        return json({ error: "invalid_request" }, 400);
      }
      const incomingFileBytes = fileBytes ?? 0;
      answer = storage.transactionSync(() => admit(storage.kv, tenant, thread, nowMs, withFile, incomingFileBytes, press));
      break;
    }
    case "/chat/jobs/admit": {
      // Exactly the tenant, the press, the chat, the time and whether the press has its task: nothing of what was asked is written here.
      if (!isRequestKey(body.requestId) || !isTime(body.nowMs) || (body.made !== undefined && body.made !== true) ||
          !Object.keys(body).every((key) => ["tenant", "requestId", "thread", "nowMs", "made"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const { requestId, nowMs } = body as { requestId: string; nowMs: number };
      const made = body.made === true;
      answer = storage.transactionSync(() => admitJobRead(storage.kv, tenant, { requestId, thread, made }, nowMs));
      break;
    }
    case "/chat/jobs/keep": {
      const { requestId, owner, nowMs } = body;
      const job = keptJobOf(body.job);
      if (!isRequestKey(requestId) || !isOwnerText(owner) || job === null || !isTime(nowMs) ||
          !Object.keys(body).every((key) => ["tenant", "requestId", "thread", "owner", "job", "nowMs", "actor"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const actor = actorOr(body.actor, { kind: "owner" });
      answer = storage.transactionSync(() => keepJob(storage.kv, tenant, requestId, thread, { owner, job, nowMs }, actor));
      break;
    }
    case "/chat/jobs/end": {
      const end = jobEndOf(body.end);
      if (!isRequestKey(body.requestId) || end === null ||
          !Object.keys(body).every((key) => ["tenant", "requestId", "end"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const { requestId } = body as { requestId: string };
      answer = storage.transactionSync(() => endJobRead(storage.kv, tenant, requestId, end));
      break;
    }
    case "/chat/jobs/remaining": {
      const remaining = remainingReplayOf(body.remaining);
      if (
        !isRequestKey(body.requestId) ||
        !isTime(body.nowMs) ||
        remaining === null ||
        (body.withBefore !== undefined && body.withBefore !== true) ||
        !Object.keys(body).every((key) => ["tenant", "requestId", "remaining", "withBefore", "nowMs"].includes(key))
      ) {
        return json({ error: "invalid_request" }, 400);
      }
      const requestId = body.requestId;
      const nowMs = body.nowMs;
      const withBefore = body.withBefore === true;
      answer = storage.transactionSync(() => saveJobRemaining(storage.kv, tenant, requestId, remaining, withBefore, nowMs));
      break;
    }
    case "/chat/commit": {
      const kept = keptExchange(body);
      if (!kept) return json({ error: "invalid_request" }, 400);
      const actor = actorOr(body.actor, { kind: "owner" });
      answer = storage.transactionSync(() => commit(storage.kv, tenant, thread, kept, actor));
      break;
    }
    case "/chat/pin": {
      // Exactly the tenant, the thread, the pin and who asked: nothing else rides on a pin.
      if (thread === null || typeof body.pinned !== "boolean" ||
          !Object.keys(body).every((key) => ["tenant", "thread", "pinned", "actor"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const actor = actorOr(body.actor, { kind: "owner" });
      const pinned = body.pinned;
      answer = storage.transactionSync(() => pin(storage.kv, tenant, thread, pinned, actor));
      break;
    }
    case "/chat/rename": {
      // Exactly the tenant, the thread, the new title and who asked: nothing else rides on a rename.
      if (thread === null || !isChatTitle(body.title) ||
          !Object.keys(body).every((key) => ["tenant", "thread", "title", "actor"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const actor = actorOr(body.actor, { kind: "owner" });
      const title = body.title;
      answer = storage.transactionSync(() => rename(storage.kv, tenant, thread, title, actor));
      break;
    }
    case "/chat/title/admit": {
      if (thread === null || !isTime(body.nowMs) ||
          !Object.keys(body).every((key) => ["tenant", "thread", "nowMs"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const nowMs = body.nowMs;
      answer = storage.transactionSync(() => admitAutoTitle(storage.kv, tenant, thread, nowMs));
      break;
    }
    case "/chat/title/apply": {
      if (thread === null || typeof body.claim !== "string" || body.claim.length === 0 || body.claim.length > 128 ||
          typeof body.title !== "string" || (body.title !== "" && !isChatTitle(body.title)) ||
          !Object.keys(body).every((key) => ["tenant", "thread", "claim", "title"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const claim = body.claim;
      const title = body.title;
      answer = storage.transactionSync(() => applyAutoTitle(storage.kv, tenant, thread, claim, title));
      break;
    }
    case "/chat/title/release": {
      if (thread === null || typeof body.claim !== "string" || body.claim.length === 0 || body.claim.length > 128 ||
          !Object.keys(body).every((key) => ["tenant", "thread", "claim"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const claim = body.claim;
      answer = storage.transactionSync(() => releaseAutoTitle(storage.kv, tenant, thread, claim));
      break;
    }
    case "/chat/model": {
      // Exactly the tenant, the model and who asked. The Worker has checked the model against the gateway's price table; the
      // object checks it again, so a model the gateway cannot price (and so cannot cap) is never kept, whoever writes.
      if (typeof body.model !== "string" || priceOf(body.model) === null ||
          !Object.keys(body).every((key) => ["tenant", "model", "actor"].includes(key))) {
        return json({ error: "invalid_request" }, 400);
      }
      const actor = actorOr(body.actor, { kind: "owner" });
      const model = body.model;
      answer = storage.transactionSync(() => {
        // Choosing the model already chosen changes nothing and writes no audit entry, as a pin that is set does not.
        if ((storage.kv.get<string>(keys.model(tenant)) ?? null) === model) return { status: 200, body: { model } };
        storage.kv.put(keys.model(tenant), model);
        auditPutSync(storage.kv, tenant, actor ? { actor, action: "chat.model_changed", subject: { model }, outcome: "ok" } : null,
          "chat.model_changed");
        return { status: 200, body: { model } };
      });
      break;
    }
    case "/chat/removal": {
      if (thread === null || typeof body.title !== "string" || typeof body.shopName !== "string" || typeof body.owner !== "string") return json({ error: "invalid_request" }, 400);
      answer = removalAction(() => {
        const current = readThreads(storage.kv, tenant).find(one => one.id === thread);
        if (!current) return { status: 404, body: { error: "thread_not_found" } };
        if (current.title !== body.title) return { status: 409, body: { error: "thread_changed" } };
        return chatRemoval.open(storage.kv, body.owner as string, { tenant,
          shopName: body.shopName as string, threadId: thread, title: current.title }, Date.now());
      });
      break;
    }
    case "/chat/removal/decision": {
      if (typeof body.approval !== "string" || typeof body.owner !== "string" || typeof body.approve !== "boolean" ||
          !Number.isSafeInteger(body.seenRevision)) return json({ error: "invalid_request" }, 400);
      answer = removalAction(() => chatRemoval.decide(storage.kv, tenant, body.owner as string,
        body.approval as string, body.seenRevision as number, body.approve as boolean, Date.now()));
      break;
    }
    case "/chat/delete": {
      if (thread === null || typeof body.approval !== "string" || typeof body.owner !== "string") return json({ error: "invalid_request" }, 400);
      const actor = actorOr(body.actor, { kind: "owner" });
      answer = removalAction(() => remove(storage.kv, tenant, thread, body.owner as string, body.approval as string, actor));
      break;
    }
    default:
      return json({ error: "not_found" }, 404);
  }
  return json(answer.body, answer.status, answer.headers);
}

/// Whether one more message may go to the model: the thread named is there and can take two more messages (the owner's
/// and Buddy's), or, for a new thread, the shop has room for one; and the hour has room, in which case this message is
/// counted in it. Answers the thread's newest messages, for the model's context. A message refused here never reaches
/// the gateway and is not counted. An owner's message that was sent on from another conversation comes back with its title
/// (`sentOnFrom`), so every later request gives the model the mark after those words; no note ever comes back, because none is kept.
/// A message that comes with a file (`withFile`) needs the thread to have room for one more (MAX_THREAD_FILES), and a kept file
/// comes back with its message, so the model reads it again in every later turn the budget holds.
/// A message to the companion (`COMPANION`, or any segment's id) is let through when the live segment has room or another
/// segment may be made (`targetOf`); nothing is made here, since the commit decides again.
/// A message whose words were read as a request first names the `press` they were read for, and why it started no job comes back too
/// (`unstarted`, item 383c2). Nothing does for a press the hour does not hold, or one that ended any other way.
function admit(kv: SyncKvStorage, tenant: string, id: string | null, nowMs: number, withFile: boolean, fileBytes: number,
  press: string | undefined): Answer {
  const threads = readThreads(kv, tenant);
  const target = targetOf(threads, id, withFile, fileBytes);
  if ("refused" in target) return target.refused;
  const hour = hourOf(kv, tenant, nowMs);
  if (hour.length >= MESSAGES_PER_HOUR) return hourFull(hour[0]!, nowMs, MESSAGES_PER_HOUR);
  kv.put(keys.hour(tenant), [...hour, nowMs]);
  const history = historyOf(kv, tenant, threads, target, HISTORY_READ);
  const wantTarget = pressTarget(target, id);
  const entry = press === undefined ? undefined : jobHourOf(kv, tenant, nowMs).find((one) => one.id === press);
  const end = entry && entry.used !== true && (entry.target ?? null) === wantTarget ? entry.end : undefined;
  return { status: 200, body: { history: history.map((message) => ({ from: message.from, text: message.text,
    ...(message.sentOnFrom !== undefined ? { sentOnFrom: message.sentOnFrom } : {}),
    ...(message.file !== undefined ? { file: message.file } : {}),
    ...(message.job !== undefined ? { job: { kind: message.job.kind, member: message.job.member } } : {}),
    ...(message.unstarted !== undefined ? { unstarted: message.unstarted } : {}) })),
    ...(end && "unclear" in end ? { unstarted: end } : {}) } };
}

/// What the owner has asked for so far at the end of a chat, when the app read it and started nothing for it: their words, oldest
/// first (item 383c2). It starts at the newest message, goes back while each message is itself one that went on from the one before
/// (`before`), and holds MAX_BEFORE at most, so a request of its own begins again, and one that was given to the team, or a message
/// that asked for nothing, ends it.
function requestSoFar(messages: MessageRecord[]): string[] {
  const words: string[] = [];
  for (const { text, unstarted } of messages.filter((one) => one.from === "owner").reverse()) {
    if (!unstarted) break;
    words.unshift(text);
    if (!unstarted.before) break;
  }
  return words;
}

/// Whether one more press of Send may be read as a job, which is then counted in the hour. A press is counted once: its second
/// delivery is let through uncounted, with how the first one ended when that is kept, and otherwise the meter refuses it by the
/// same id before anything is held or sent (model-meter.ts, `already_sent`).
/// A press is read only for a chat that can take it (`targetOf`), so the owner pays for nothing that would not be shown. A new one is
/// refused here with what is wrong with its chat, and is not counted. One the hour knows may be the second delivery of a press that
/// is still being read, so it is never told that nothing was done: `sentBefore`, and the route then says what is known of it. That is
/// also all there is to say of a press whose task was made (`made`), since its words were read once and are not read again.
/// With one that may be read comes what the owner asked for just before it in that chat and nothing was started for (`before`,
/// `requestSoFar`), since the new words may go on with it.
function admitJobRead(kv: SyncKvStorage, tenant: string, press: { requestId: string; thread: string | null; made: boolean }, nowMs: number): Answer {
  const { requestId, thread, made } = press;
  const hour = jobHourOf(kv, tenant, nowMs);
  const known = hour.find((one) => one.id === requestId);
  if (known?.end) return { status: 200, body: { counted: false, end: known.end } };
  const threads = readThreads(kv, tenant);
  const target = made ? null : targetOf(threads, thread, false);
  if (target === null || (known && "refused" in target)) return { status: 200, body: { counted: false, sentBefore: true } };
  if ("refused" in target) return target.refused;
  if (!known) {
    if (hour.length >= JOB_READS_PER_HOUR) return hourFull(hour[0]!.at, nowMs, JOB_READS_PER_HOUR);
    const bound = pressTarget(target, thread);
    kv.put(keys.jobHour(tenant), [...hour, { id: requestId, at: nowMs, ...(bound !== null ? { target: bound } : {}) }]);
  }
  // Each of the owner's messages has Manut's answer after it.
  const before = requestSoFar(historyOf(kv, tenant, threads, target, 2 * MAX_BEFORE));
  return { status: 200, body: { counted: !known, ...(before.length > 0 ? { before } : {}) } };
}

/// Keeps how a press ended, once: the first end stands. A press the hour has let go of, or whose workspace was wiped since, is
/// not written back.
function endJobRead(kv: SyncKvStorage, tenant: string, requestId: string, end: JobEnd): Answer {
  const hour = kv.get<JobPress[]>(keys.jobHour(tenant)) ?? [];
  const press = hour.find((one) => one.id === requestId);
  if (!press || press.end) return { status: 200, body: { kept: false } };
  kv.put(keys.jobHour(tenant), hour.map((one) => (one === press ? { ...one, end } : one)));
  return { status: 200, body: { kept: true } };
}

/// Keeps a request the app gave to the team, in the chat it was asked in or a new one: the owner's words, and the line that says who
/// has the job (`commit`), with the record of where they are. Once for each job, answered 201: when that record is there the answer is
/// 200 with the two messages it names, whatever this call says, or 404 `thread_not_found` when the owner removed their chat since.
/// A workspace that was wiped while the job was starting has no record of its own any more, and gets nothing back (403
/// `workspace_gone`). The words were sent, and given to the model that read them, when the press was let through, which the hour
/// keeps. A line written once the hour has let go of the press is dated when it is written, and says nothing of when the words were
/// seen, since this object no longer has the time. The hour of the chat's own messages is not counted: this one has its own
/// (JOB_READS_PER_HOUR).
function keepJob(kv: SyncKvStorage, tenant: string, requestId: string, id: string | null, kept: { owner: string; job: KeptJob; nowMs: number },
  actor: AuditActor | undefined): Answer {
  const line = kv.get<JobLine>(keys.jobLine(tenant, kept.job.taskId));
  if (line) {
    const thread = readThreads(kv, tenant).find((one) => one.id === line.thread);
    const [mine, buddys] = [line.n, line.n + 1].map((n) => kv.get<MessageRecord>(keys.message(tenant, line.thread, n)));
    if (!thread || !mine || !buddys) return { status: 404, body: { error: "thread_not_found" } };
    return { status: 200, body: { thread: threadView(thread), message: messageView(mine), answer: messageView(buddys) } };
  }
  if (kv.get(pilotShopKey(tenant)) === undefined) return { status: 403, body: { error: "workspace_gone" } };
  const press = (kv.get<JobPress[]>(keys.jobHour(tenant)) ?? []).find((one) => one.id === requestId);
  if (press) {
    const threads = readThreads(kv, tenant);
    const named = id === null || id === COMPANION ? null : threads.find((one) => one.id === id) ?? null;
    const requested = id === COMPANION || named?.companion ? COMPANION : id;
    if ((press.target ?? null) !== requested) return { status: 409, body: { error: "thread_mismatch" } };
  }
  const at = Math.min(press?.at ?? kept.nowMs, kept.nowMs);
  const written = commit(kv, tenant, id, { ...kept, sentAtMs: at, ...(press ? { seenAtMs: at } : {}), answer: "" }, actor);
  return written.status === 200 ? { ...written, status: 201 } : written;
}

/// The job a line is about, checked: exactly its kind and its member as codes and its task's id, so nothing a person wrote can be
/// kept as one. Null for anything else.
function keptJobOf(value: unknown): KeptJob | null {
  if (!isRecord(value) || Object.keys(value).length !== 3) return null;
  const { kind, member, taskId } = value;
  const code = (one: unknown): one is string => typeof one === "string" && END_CODE.test(one);
  return code(kind) && code(member) && typeof taskId === "string" && JOB_TASK.test(taskId) ? { kind, member, taskId } : null;
}

/// A code as the routes answer one (`team_paused`), or a switch's name (`officeCloud`): never a sentence.
const END_CODE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/// How a press ended, checked: codes, a status that is a refusal's and a count, or null for anything else, so nothing a person
/// wrote can be kept with a press.
function jobEndOf(value: unknown): JobEnd | null {
  if (!isRecord(value)) return null;
  const only = (...names: string[]) => Object.keys(value).every((key) => names.includes(key));
  const code = (one: unknown): one is string => typeof one === "string" && END_CODE.test(one);
  if (value.unclear !== undefined) {
    const { unclear, found, before } = value;
    if (!only("unclear", "found", "before") || !code(unclear) || (before !== undefined && before !== true)) return null;
    if (found !== undefined && !isWhole(found, 0, Number.MAX_SAFE_INTEGER)) return null;
    return { unclear, ...(found !== undefined ? { found } : {}), ...(before ? { before } : {}) };
  }
  const { error, status, feature, kind } = value;
  if (!only("error", "status", "feature", "kind") || !code(error)) return null;
  if (typeof status !== "number" || !Number.isInteger(status) || status < 400 || status > 599) return null;
  if ((feature !== undefined && !code(feature)) || (kind !== undefined && !code(kind))) return null;
  return { error, status, ...(feature !== undefined ? { feature } : {}), ...(kind !== undefined ? { kind } : {}) };
}

type RemainingReplayItem = { kind: string; member: string; to?: string; status: string };
type RemainingReplay = { id: string; at: number; remaining: RemainingReplayItem[]; withBefore?: true };
const REMAINING_REPLAY_STATUSES = new Set([
  "waiting",
  "member_paused",
  "member_off",
  "never",
  "customer_not_found",
  "customer_ambiguous",
]);

function remainingReplayOf(value: unknown): RemainingReplayItem[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 4) return null;
  const out: RemainingReplayItem[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    if (!Object.keys(item).every((k) => k === "kind" || k === "member" || k === "to" || k === "status")) return null;
    if (typeof item.kind !== "string" || !END_CODE.test(item.kind)) return null;
    if (typeof item.member !== "string" || !END_CODE.test(item.member)) return null;
    if (typeof item.status !== "string" || !REMAINING_REPLAY_STATUSES.has(item.status)) return null;
    let to: string | undefined;
    if (item.to !== undefined) {
      if (item.kind !== "reply" || typeof item.to !== "string") return null;
      const clean = item.to.trim();
      if (!clean || [...clean].length > 64 || TITLE_REFUSED.test(clean)) return null;
      to = clean;
    }
    out.push({ kind: item.kind, member: item.member, ...(to !== undefined ? { to } : {}), status: item.status });
  }
  return out;
}

/// Keeps a 1-hour TTL replay snapshot of remaining parts for a multi-job press (item 383k) outside `chat-job-hour`,
/// pruned alongside the hourly window and wiped on tenant deletion. First write wins per `requestId`.
function saveJobRemaining(
  kv: SyncKvStorage,
  tenant: string,
  requestId: string,
  remaining: RemainingReplayItem[],
  withBefore: boolean,
  nowMs: number,
): Answer {
  const recent = (kv.get<RemainingReplay[]>(keys.jobRemaining(tenant)) ?? []).filter((one) => one.at > nowMs - HOUR_MS);
  if (!recent.some((one) => one.id === requestId)) {
    recent.push({ id: requestId, at: nowMs, remaining, ...(withBefore ? { withBefore: true as const } : {}) });
    while (recent.length > JOB_READS_PER_HOUR) recent.shift();
    kv.put(keys.jobRemaining(tenant), recent);
  }
  return { status: 200, body: { saved: true } };
}

/// The refusal of a full hour: it has room again once its oldest entry is an hour old.
function hourFull(oldest: number, nowMs: number, perHour: number): Answer {
  const retryAfter = Math.max(1, Math.ceil((oldest + HOUR_MS - nowMs) / 1000));
  return { status: 429, body: { error: "rate_limited", retryAfter, perHour }, headers: { "retry-after": String(retryAfter) } };
}

type Exchange = {
  owner: string;
  sentOnFrom?: string;
  noted?: true;
  file?: KeptFile;
  sentAtMs: number;
  /// When the admit let the message through to the model (item 343): never before it was sent, never after Buddy answered.
  seenAtMs?: number;
  answer: string;
  /// How Buddy's answer ended. A job's line is no answer of a model's, and has none.
  stopReason?: string;
  /// Priced model id that produced Buddy's answer. Omitted for job-only entries and older records.
  model?: string;
  /// The job the owner's words were given to the team as, in place of an answer (item 383c1).
  job?: KeptJob;
  /// Why the app started nothing for the owner's words, when it read them first (item 383c2).
  unstarted?: Unstarted;
  /// The `JobPress` id whose `unstarted` reason is being committed, so the press is marked `used` once in the commit transaction.
  press?: string;
  nowMs: number;
};

/// Whether `text` can be kept as the owner's words: 1 to MAX_TEXT_CHARS characters with something in them.
const isOwnerText = (text: unknown): text is string =>
  typeof text === "string" && text.trim() !== "" && [...text].length <= MAX_TEXT_CHARS;

/// The exchange a commit keeps, checked: the owner's words (1 to MAX_TEXT_CHARS characters), the title of the conversation
/// they were sent on from if they were (`isSentOnFrom`), whether the message went with a note (only `true`, never the note),
/// Buddy's words (empty for a refusal that said nothing, up to MAX_ANSWER_CHARS), the stop reason as a code, and the two
/// times, a file if the owner attached one (`isKeptFile`), when the admit let the message through (`seenAtMs`, between the two
/// times), and why the app started nothing for the words if it read them first (`unstarted`, a press's end that is no refusal).
/// Null for anything else.
function keptExchange(body: Record<string, unknown>): Exchange | null {
  const { owner, sentOnFrom, noted, file, sentAtMs, seenAtMs, answer, stopReason, model, press, nowMs } = body;
  const unstarted = body.unstarted === undefined ? undefined : jobEndOf(body.unstarted);
  if (unstarted === null || (unstarted && !("unclear" in unstarted))) return null;
  if (press !== undefined && (!isRequestKey(press) || unstarted === undefined)) return null;
  if (!isOwnerText(owner)) return null;
  if (sentOnFrom !== undefined && !isSentOnFrom(sentOnFrom)) return null;
  if (noted !== undefined && noted !== true) return null;
  if (file !== undefined && !isKeptFile(file)) return null;
  if (typeof answer !== "string" || [...answer].length > MAX_ANSWER_CHARS) return null;
  if (typeof stopReason !== "string" || !STOP_REASON.test(stopReason)) return null;
  if (model !== undefined && (typeof model !== "string" || priceOf(model) === null)) return null;
  if (!isTime(sentAtMs) || !isTime(nowMs) || sentAtMs > nowMs) return null;
  if (seenAtMs !== undefined && (!isTime(seenAtMs) || seenAtMs < sentAtMs || seenAtMs > nowMs)) return null;
  return { owner, ...(sentOnFrom !== undefined ? { sentOnFrom } : {}), ...(noted === true ? { noted } : {}),
    ...(file !== undefined ? { file: isMediaFile(file) ? keptMedia(file) : { name: file.name, text: file.text } } : {}), sentAtMs,
    ...(seenAtMs !== undefined ? { seenAtMs } : {}), answer, stopReason,
    ...(model !== undefined ? { model } : {}), ...(unstarted ? { unstarted } : {}),
    ...(press !== undefined ? { press } : {}), nowMs };
}

/// Keeps one exchange: the owner's message and Buddy's answer, in the thread named or a new one, with the thread's record
/// and the audit entry, in one transaction. The checks of `admit` run again, as the thread may have gone or filled while
/// Buddy answered. A companion exchange the live segment cannot take makes the next segment here, in this transaction, so
/// two exchanges at the boundary make one new segment between them and lose neither. With a request that was given to the team
/// (`kept.job`) goes the record of where its line is.
function commit(kv: SyncKvStorage, tenant: string, id: string | null, kept: Exchange, actor: AuditActor | undefined): Answer {
  const threads = readThreads(kv, tenant);
  const addedBytes = kept.file && !isMediaFile(kept.file) ? utf8Bytes(kept.file.text) : 0;
  const target = targetOf(threads, id, kept.file !== undefined, addedBytes);
  if ("refused" in target) return target.refused;
  let unstarted = kept.unstarted;
  let markUsed: JobPress[] | null = null;
  if (unstarted !== undefined && kept.press !== undefined) {
    const jobHour = kv.get<JobPress[]>(keys.jobHour(tenant)) ?? [];
    const entry = jobHour.find((one) => one.id === kept.press);
    if (entry) {
      // Drop `unstarted` if another concurrent commit already consumed this press or the target thread disagrees.
      if (entry.used === true || (entry.target ?? null) !== pressTarget(target, id)) {
        unstarted = undefined;
      } else {
        markUsed = jobHour.map((one) => (one === entry ? { ...one, used: true as const } : one));
      }
    }
  }
  const thread: ThreadRecord = target.thread ?? {
    id: sortableId("cht", kept.sentAtMs, 0), title: titleOf(kept.owner), createdAt: kept.sentAtMs,
    updatedAt: kept.sentAtMs, count: 0, next: 1,
    ...(target.companion ? { companion: true as const, segment: (target.previous?.segment ?? 0) + 1 } : {}),
    ...(target.previous ? { continues: target.previous.id } : {}),
  };
  const mine: MessageRecord = { id: `m${thread.next}`, from: "owner", text: kept.owner, at: kept.sentAtMs,
    ...(kept.sentOnFrom !== undefined ? { sentOnFrom: kept.sentOnFrom } : {}), ...(kept.noted ? { noted: true as const } : {}),
    ...(kept.file ? { file: kept.file } : {}), ...(kept.seenAtMs !== undefined ? { seenAt: kept.seenAtMs } : {}),
    ...(unstarted ? { unstarted } : {}) };
  const buddys: MessageRecord = { id: `m${thread.next + 1}`, from: "buddy", text: kept.answer, at: kept.nowMs,
    ...(kept.stopReason !== undefined ? { stopReason: kept.stopReason } : {}),
    ...(kept.model !== undefined ? { model: kept.model } : {}),
    ...(kept.job ? { job: kept.job } : {}) };
  kv.put(keys.message(tenant, thread.id, thread.next), mine);
  kv.put(keys.message(tenant, thread.id, thread.next + 1), buddys);
  if (kept.job) kv.put(keys.jobLine(tenant, kept.job.taskId), { thread: thread.id, n: thread.next } satisfies JobLine);
  const files = (thread.files ?? 0) + (kept.file ? 1 : 0);
  const keepFileBytes = files > 0 && (kept.file !== undefined || thread.fileBytes !== undefined);
  const fileBytes = keepFileBytes ? threadFileBytes(thread) + addedBytes : undefined;
  const updated: ThreadRecord = { ...thread, count: thread.count + 2, next: thread.next + 2, updatedAt: kept.nowMs,
    ...(files > 0 ? { files } : {}), ...(fileBytes !== undefined ? { fileBytes } : {}) };
  kv.put(keys.threads(tenant), [updated, ...threads.filter((one) => one.id !== updated.id)]);
  if (markUsed) kv.put(keys.jobHour(tenant), markUsed);
  auditPutSync(kv, tenant, actor ? { actor, action: "chat.message_sent",
    subject: { threadId: updated.id, messageId: mine.id }, outcome: "ok" } : null, "chat.message_sent");
  return { status: 200, body: { thread: threadView(updated), message: messageView(mine), answer: messageView(buddys) } };
}

/// The owner's pin on one task thread, set or cleared, with the audit entry naming the thread by its id, in one transaction.
/// A companion segment is refused (409 `not_pinnable`): the companion is always the Manut tab, so a pin would only list it
/// twice. Setting a pin that is set, or clearing one that is not, changes nothing and writes no audit entry.
function pin(kv: SyncKvStorage, tenant: string, id: string, pinned: boolean, actor: AuditActor | undefined): Answer {
  const threads = readThreads(kv, tenant);
  const current = threads.find((one) => one.id === id);
  if (!current) return { status: 404, body: { error: "thread_not_found" } };
  if (current.companion) return { status: 409, body: { error: "not_pinnable" } };
  if ((current.pinned === true) === pinned) return { status: 200, body: { thread: threadView(current) } };
  const { pinned: _was, ...rest } = current;
  const updated: ThreadRecord = pinned ? { ...rest, pinned: true } : rest;
  // The list keeps its order: a pin is not a write to the conversation, so it does not move the thread to the top.
  kv.put(keys.threads(tenant), threads.map((one) => (one.id === id ? updated : one)));
  const action = pinned ? "chat.thread_pinned" : "chat.thread_unpinned";
  auditPutSync(kv, tenant, actor ? { actor, action, subject: { threadId: id }, outcome: "ok" } : null, action);
  return { status: 200, body: { thread: threadView(updated) } };
}

/// The owner's rename of one task thread, masked and marked `titleCustom: true` so no auto-generated title can replace it
/// afterwards, with its audit entry naming the thread by its id alone, in one transaction. A companion segment is refused
/// (409 `not_renamable`), and renaming to the exact title already set by hand changes nothing and writes no second entry.
function rename(kv: SyncKvStorage, tenant: string, id: string, title: string, actor: AuditActor | undefined): Answer {
  const threads = readThreads(kv, tenant);
  const current = threads.find((one) => one.id === id);
  if (!current) return { status: 404, body: { error: "thread_not_found" } };
  if (current.companion) return { status: 409, body: { error: "not_renamable" } };
  // Redact before cutting in case masking expands a short secret past MAX_TITLE_CHARS.
  const next = [...maskSecrets(title)].slice(0, MAX_TITLE_CHARS).join("").trim();
  if (!next) return { status: 400, body: { error: "invalid_title" } };
  if (current.title === next && current.titleCustom === true) return { status: 200, body: { thread: threadView(current) } };
  const { titleClaim: _dropClaim, ...base } = current;
  const updated: ThreadRecord = { ...base, title: next, titleCustom: true };
  // Keep the list order and updatedAt intact: renaming arranges the sidebar without pulling an older chat into Today.
  kv.put(keys.threads(tenant), threads.map((one) => (one.id === id ? updated : one)));
  auditPutSync(kv, tenant, actor ? { actor, action: "chat.thread_renamed", subject: { threadId: id }, outcome: "ok" } : null,
    "chat.thread_renamed");
  return { status: 200, body: { thread: threadView(updated) } };
}

/// Checks whether a task thread may receive a one-time model-generated title, claims it in-flight with an expiring nonce
/// before any model call is sent, and returns its first exchange for the prompt. A thread renamed by hand (`titleCustom`),
/// already settled (`titleGenerated`), holding a live in-flight claim (`titleClaim.until > nowMs`), or older than its first
/// exchange (`count > 2`, settled without calling the model) answers `ready: false` so the Worker spends no model call.
function admitAutoTitle(kv: SyncKvStorage, tenant: string, id: string, nowMs: number): Answer {
  const threads = readThreads(kv, tenant);
  const current = threads.find((one) => one.id === id);
  if (!current) return { status: 404, body: { error: "thread_not_found" } };
  if (current.companion) return { status: 409, body: { error: "not_renamable" } };
  if (current.titleCustom === true || current.titleGenerated === true) {
    return { status: 200, body: { ready: false, thread: threadView(current) } };
  }
  // Check for a live in-flight claim before settling an older thread, so a retry arriving after a second exchange does
  // not cancel title generation that is already running.
  if (current.titleClaim && current.titleClaim.until > nowMs) {
    return { status: 200, body: { ready: false, thread: threadView(current) } };
  }
  if (current.count > 2) {
    const { titleClaim: _dropClaim, ...base } = current;
    const settled: ThreadRecord = { ...base, titleGenerated: true };
    kv.put(keys.threads(tenant), threads.map((one) => (one.id === id ? settled : one)));
    return { status: 200, body: { ready: false, thread: threadView(settled) } };
  }
  const firstTwo = [...kv.list<MessageRecord>({ prefix: keys.thread(tenant, id), limit: 2 })].map(([, m]) => m);
  const owner = firstTwo.find((m) => m.from === "owner");
  const buddy = firstTwo.find((m) => m.from === "buddy");
  if (!owner || !buddy) return { status: 409, body: { error: "not_ready" } };
  const claim = crypto.randomUUID();
  const claimed: ThreadRecord = { ...current, titleClaim: { nonce: claim, until: nowMs + TITLE_CLAIM_TTL_MS } };
  kv.put(keys.threads(tenant), threads.map((one) => (one.id === id ? claimed : one)));
  return { status: 200, body: { ready: true, claim, thread: threadView(claimed), owner: owner.text, buddy: buddy.text } };
}

/// Commits a model-generated short title once on a matching claim nonce, re-checking inside the transaction after the model
/// await: if the owner renamed the thread manually (`titleCustom`), a title already settled (`titleGenerated`), or the claim
/// was cleared/replaced by another caller, the late title is dropped and the current record stays untouched. An empty `title`
/// marks the attempt settled while keeping the initial first-words title.
function applyAutoTitle(kv: SyncKvStorage, tenant: string, id: string, claim: string, title: string): Answer {
  const threads = readThreads(kv, tenant);
  const current = threads.find((one) => one.id === id);
  if (!current) return { status: 404, body: { error: "thread_not_found" } };
  if (current.companion) return { status: 409, body: { error: "not_renamable" } };
  if (current.titleCustom === true || current.titleGenerated === true || current.titleClaim?.nonce !== claim) {
    return { status: 200, body: { thread: threadView(current), generated: false } };
  }
  const { titleClaim: _dropClaim, ...base } = current;
  const next = title === "" ? "" : cleanAutoTitle(title, AUTO_TITLE_MAX_CHARS);
  if (!next) {
    const settled: ThreadRecord = { ...base, titleGenerated: true };
    kv.put(keys.threads(tenant), threads.map((one) => (one.id === id ? settled : one)));
    return { status: 200, body: { thread: threadView(settled), generated: false } };
  }
  const updated: ThreadRecord = { ...base, title: next, titleGenerated: true };
  kv.put(keys.threads(tenant), threads.map((one) => (one.id === id ? updated : one)));
  return { status: 200, body: { thread: threadView(updated), generated: true } };
}

/// Releases an in-flight auto-title claim if its nonce still matches, without marking the thread settled, when the gateway
/// refuses or fails before returning an answer.
function releaseAutoTitle(kv: SyncKvStorage, tenant: string, id: string, claim: string): Answer {
  const threads = readThreads(kv, tenant);
  const current = threads.find((one) => one.id === id);
  if (!current) return { status: 404, body: { error: "thread_not_found" } };
  if (current.titleClaim?.nonce !== claim) return { status: 200, body: { released: false } };
  const { titleClaim: _dropClaim, ...base } = current;
  kv.put(keys.threads(tenant), threads.map((one) => (one.id === id ? base : one)));
  return { status: 200, body: { released: true } };
}

/// The owner's deletion of one thread: its record and every message, with the audit entry, in one transaction. A thread
/// holds at most MAX_THREAD_MESSAGES keys, so one transaction takes it whole.
function remove(kv: SyncKvStorage, tenant: string, id: string, owner: string, approval: string, actor: AuditActor | undefined): { status: number; body: unknown } {
  const now = Date.now();
  const permission = chatRemoval.permission(kv, tenant, owner, id, approval, now);
  if (!permission.ok) return permission.answer;
  const threads = readThreads(kv, tenant);
  if (!threads.some((one) => one.id === id)) return { status: 404, body: { error: "thread_not_found" } };
  const title = threads.find(one => one.id === id)!.title;
  if (permission.detail.title !== title) return { status: 409, body: { error: "thread_changed" } };
  kv.put(chatRemoval.key(tenant, approval), chatRemoval.consumed(permission.stored, now));
  // Deleting a conversation switches its chat links off in the same transaction, so no copy of it opens afterwards
  // (chat-link-store.ts).
  endThreadLinks(kv, tenant, id, now);
  const doomed = [...kv.list({ prefix: keys.thread(tenant, id) })].map(([key]) => key);
  for (const key of doomed) kv.delete(key);
  const rest = threads.filter((one) => one.id !== id);
  if (rest.length) kv.put(keys.threads(tenant), rest);
  else kv.delete(keys.threads(tenant));
  auditPutSync(kv, tenant, actor ? { actor, action: "chat.thread_deleted", subject: { threadId: id }, outcome: "ok" } : null,
    "chat.thread_deleted");
  return { status: 200, body: { id } };
}

/// One thread and a page of its messages, oldest first: the newest `limit`, or the `limit` before the message `before`
/// names. `next` is the id to ask the page before this one with, or null when this page reaches the first message.
function readThread(kv: SyncKvStorage, tenant: string, url: URL): Response {
  const id = url.searchParams.get("id") ?? "";
  if (!THREAD_ID.test(id)) return json({ error: "invalid_request" }, 400);
  const before = url.searchParams.get("before");
  const beforeN = before === null ? null : Number(MESSAGE_ID.exec(before)?.[1] ?? NaN);
  if (beforeN !== null && !Number.isSafeInteger(beforeN)) return json({ error: "invalid_request" }, 400);
  const limitText = url.searchParams.get("limit");
  const limit = limitText === null ? PAGE_DEFAULT : Number(limitText);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > PAGE_MAX || (limitText !== null && !/^\d+$/.test(limitText))) {
    return json({ error: "invalid_request" }, 400);
  }
  const thread = readThreads(kv, tenant).find((one) => one.id === id);
  if (!thread) return json({ error: "thread_not_found" }, 404);
  const page = [...kv.list<MessageRecord>({ prefix: keys.thread(tenant, id), reverse: true, limit: limit + 1,
    ...(beforeN !== null ? { end: keys.message(tenant, id, beforeN) } : {}) })].map(([, message]) => message);
  const more = page.length > limit;
  const shown = page.slice(0, limit).reverse();
  return json({ thread: threadView(thread), messages: shown.map(messageView), next: more ? shown[0]!.id : null });
}

/// One conversation's title, how many messages it holds, and its newest `limit` messages, oldest first, for a chat link's
/// copy (chat-link-store.ts), or null when the shop has no such conversation. A file is named, never given: a copy never
/// holds a file's words. A job is given by its kind and whose it is, never by its task, which nobody but the owner may name.
/// Read inside the caller's transaction, so the copy is the conversation at one moment.
export function threadSnapshot(kv: SyncKvStorage, tenant: string, id: string, limit: number): { title: string; count: number;
  messages: { from: "owner" | "buddy"; text: string; at: number; file?: string; job?: { kind: string; member: string } }[] } | null {
  const thread = readThreads(kv, tenant).find((one) => one.id === id);
  if (!thread) return null;
  return { title: thread.title, count: thread.count, messages: lastMessages(kv, tenant, id, limit).map((message) => ({
    from: message.from, text: message.text, at: message.at, ...(message.file ? { file: message.file.name } : {}),
    ...(message.job ? { job: { kind: message.job.kind, member: message.job.member } } : {}) })) };
}

/// Every thread, newest first, each with every message, oldest first: what the tenant export carries as `chat`. A message's
/// file goes with it, name and words, since the export promises everything the owner gave the chat.
function exportChat(kv: SyncKvStorage, tenant: string):
  { model: string | null; threads: (ThreadView & { messages: ExportedMessage[] })[] } {
  return {
    model: kv.get<string>(keys.model(tenant)) ?? null,
    threads: readThreads(kv, tenant).map((thread) => ({
      ...threadView(thread),
      messages: [...kv.list<MessageRecord>({ prefix: keys.thread(tenant, thread.id) })].map(([, message]) =>
        exportedMessage(message)),
    })),
  };
}

/// The bounds of one search of the chat (item 348a; docs/decisions/348a-search-api.md has the arithmetic). Messages are one
/// key each, so a search reads newest first and stops at the first of: SEARCH_MAX_KEYS message keys read, SEARCH_MAX_CHARS
/// characters (UTF-16 units) of message records read, a file's words included, or SEARCH_MAX_MS by the object's clock (which
/// workerd moves only between I/O, so in practice the two counts are what bind). Characters are counted as each page is
/// loaded, and a page is sized so that it cannot carry the count more than one record past SEARCH_MAX_CHARS.
/// Stopping at a bound with history left unread answers `partial: true`.
export const SEARCH_MAX_KEYS = 1_000;
export const SEARCH_MAX_CHARS = 500_000;
const SEARCH_MAX_MS = 200;
/// The most hits one search answers, of every kind together; the Worker asks for at most this many.
export const SEARCH_MAX_HITS = 50;
/// Message keys read from one thread at a time.
const SEARCH_PAGE = 25;
/// The most characters one message record can hold: the longer of an owner's words and Buddy's answer, a file's words and its
/// name, and the newline between the text and the name. `kv.list` takes a count of records and not of characters, so this is
/// what a page is sized by.
const SEARCH_MAX_RECORD_CHARS = Math.max(MAX_TEXT_CHARS, MAX_ANSWER_CHARS) + MAX_FILE_CHARS + MAX_FILE_NAME_CHARS + 1;
/// What a message record weighs in the scan's character count: its words, a file's name and its words.
function recordChars(message: MessageRecord): number {
  const file = message.file;
  if (!file) return message.text.length;
  return message.text.length + 1 + file.name.length + (isMediaFile(file) ? 0 : file.text.length);
}

/// What the chat's search answers for one hit: a thread whose title matched, or one message. Only a snippet travels, never a
/// whole message.
export type ChatSearchHit =
  | { kind: "thread"; threadId: string; at: number; snippet: string }
  | { kind: "message"; threadId: string; messageId: string; from: "owner" | "buddy"; at: number; snippet: string };

/// One thread's place in the scan: the messages read from it and not yet compared, the key the next page ends before, and
/// the newest time any message still unread there can have (its newest message's at first, then the last one compared).
/// `read` counts the records loaded from the thread, so a page that ends exactly on its first message is known to be the
/// last without another read (a thread's `count` is the number of message keys it holds).
type Cursor = { thread: ThreadRecord; buffered: MessageRecord[]; end: string | null; done: boolean; bound: number; read: number };

/// The chat's part of a search: thread titles (one key, read whole), then messages newest first across every thread, merged
/// by time, until `limit` messages matched or a bound was reached. Read only, so it needs no transaction: a message written
/// while the scan runs is simply not found this time.
export function searchChat(kv: SyncKvStorage, tenant: string, needle: string, limit: number, now: () => number):
  { hits: ChatSearchHit[]; partial: boolean; keysRead: number } {
  const started = now();
  const threads = readThreads(kv, tenant);
  const hits: ChatSearchHit[] = [];
  for (const thread of threads) {
    const snippet = snippetOf(thread.title, needle);
    if (snippet !== null) hits.push({ kind: "thread", threadId: thread.id, at: thread.updatedAt, snippet });
  }
  const cursors: Cursor[] = threads.map((thread) => ({ thread, buffered: [], end: null, done: thread.count === 0,
    bound: thread.updatedAt, read: 0 }));
  let keysRead = 0;
  let chars = 0;
  let found = 0;
  while (found < limit) {
    // The thread whose next unread message may be the newest of all. A thread's bound never rises, so taking the highest
    // bound each time reads every thread's messages in one order, newest first, without reading ahead.
    let next: Cursor | null = null;
    for (const cursor of cursors) {
      if (cursor.buffered.length === 0 && cursor.done) continue;
      if (!next || cursor.bound > next.bound) next = cursor;
    }
    if (!next) break;
    if (next.buffered.length === 0) {
      if (keysRead >= SEARCH_MAX_KEYS || chars >= SEARCH_MAX_CHARS || now() - started > SEARCH_MAX_MS) {
        return { hits, partial: true, keysRead };
      }
      // Only as many records as the budget left could hold if each were the longest, and always at least one, so what has
      // been read never passes the bound by more than one record.
      const room = Math.floor((SEARCH_MAX_CHARS - chars) / SEARCH_MAX_RECORD_CHARS);
      const want = Math.min(SEARCH_PAGE, SEARCH_MAX_KEYS - keysRead, Math.max(1, room));
      const page = [...kv.list<MessageRecord>({ prefix: keys.thread(tenant, next.thread.id), reverse: true,
        limit: want, ...(next.end !== null ? { end: next.end } : {}) })];
      keysRead += page.length;
      for (const [, message] of page) chars += recordChars(message);
      if (page.length === 0) {
        next.done = true;
        continue;
      }
      next.end = page[page.length - 1]![0];
      next.buffered = page.map(([, message]) => message);
      // A short page, or one that brings the records read to the thread's count, is its first message reached. The count
      // matters when the last page fills `want` exactly: without it the key guard would answer partial with nothing unread.
      next.read += page.length;
      if (page.length < want || next.read >= next.thread.count) next.done = true;
      next.bound = next.buffered[0]!.at;
      continue;
    }
    const message = next.buffered.shift()!;
    next.bound = next.buffered[0]?.at ?? message.at;
    const text = message.file ? `${message.text}\n${message.file.name}` : message.text;
    const snippet = snippetOf(text, needle);
    if (snippet !== null) {
      hits.push({ kind: "message", threadId: next.thread.id, messageId: message.id, from: message.from, at: message.at,
        snippet });
      found++;
    }
  }
  return { hits, partial: false, keysRead };
}

/// Part of the TenantObject's tenant wipe: every thread, message, job's line, removal approval and the hour's two counts, a page
/// at a time.
export async function wipeChatTenant(storage: DurableObjectStorage, tenant: string): Promise<void> {
  const doomed = [keys.threads(tenant), keys.hour(tenant), keys.jobHour(tenant), keys.jobRemaining(tenant), keys.model(tenant)];
  for await (const page of keyPages(storage, keys.messages(tenant))) doomed.push(...page);
  for await (const page of keyPages(storage, keys.jobLines(tenant))) doomed.push(...page);
  for await (const page of keyPages(storage, `chat-removal:${enc(tenant)}:`)) doomed.push(...page);
  for (let i = 0; i < doomed.length; i += STORAGE_BATCH) await storage.delete(doomed.slice(i, i + STORAGE_BATCH));
}
