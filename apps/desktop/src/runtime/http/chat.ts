// Buddy's chat on the connected runtime (item 102l-2; docs/connected-chat.md, B; the routes are docs/pilot-api.md, "Chat"): a message
// to Buddy, in its main chat or in one of its conversations, posted with the owner's session of the shop the chat is of, and Buddy's
// answer shown as one turn; the shop's conversations listed beside its tasks, opened, made, read further back (`older`, item 102l-6) and
// removed (`remove`, item 102l-6: the one write here that deletes, which the screens ask about first and which cannot be taken back).
//
// Rules this module keeps:
// - Only the owner chats. A message and a conversation's messages go with the owner session of the shop the chat is of:
//   for Buddy's main chat the shop the switcher showed when the chat was opened (`opened`), for a conversation the shop it was listed
//   or made for, and never the shop the switcher shows by the time the person presses Send, as the owner's other changes go to the
//   shop their list was read for. A shop the person helps at is refused here (`owner_only`) with nothing sent, as the API refuses a
//   helper's session: a helper's message would spend the owner's money. A person in no shop has no chat (`no_shop`): the API answers
//   a person's own sign-in 404, since a chat is a shop's.
// - What the API would refuse for a message is refused here first, with nothing sent: a blank message, one of more than 8,000
//   characters once trimmed, counted by character as the API counts them (Thai as any other), a note that is not a whole note, and a
//   title for the conversation the words were sent on from that the API would not keep.
// - A message is posted once. A refusal marks the message not sent with the reason, in the person's words; nothing is queued, retried or
//   sent again from here (the store keeps the row with its reason, as for any send that failed). A message whose answer was lost, or
//   cannot be read, may have been taken: it is refused with a code of its own (`UNCONFIRMED`), which the store never says as not sent
//   (item 383c3b). The messages of one chat go one at a time, in the order they were sent, so a second message to a conversation the
//   first is still making goes to the conversation the API made, never to a second new one.
// - Buddy's answer is shown as one turn of the chat (`turn.start`, its `message`, `turn.end`), and only once the API answered. A turn
//   that started before the API let the message through would end Failed for a refusal (a Failed line, a sound, a notification),
//   where a refused message is a message not sent.
// - An answer that comes late changes nothing it is not part of (item 383c3b). It is shown only while the workspace the message was sent
//   in is shown, and in Buddy's main chat only while that is the same chat: the main chat of a workspace shown again after another starts
//   empty. After a sign-out it is dropped, and so is every message still waiting behind it: whoever signs in next, those words are not
//   theirs to send.
// - Words the person typed for Buddy themselves (`may_give`) are read as a request for the team before they go as a message (item 383c3c;
//   chatAsk.ts has the rules of that). When they ask for a job the team can do, the API starts it and keeps the words in the chat with a
//   message of Buddy's that has none: `chat.send` answers with that line (`given`), and no turn is told, as nobody answers in words. Any
//   other words go on as the message they are. While it is not known whether a job was started they go nowhere, and that is what is said.
// - Such a job only reads and prepares. Nothing here sends, posts, pays or decides anything of the shop's, and nothing of the shop's is
//   deleted but one of Buddy's own conversations; approvals still settle only through the decide route (CLAUDE.md).
// - Removal (item 172) uses the conversation's own shop session: opening asks with its id and displayed title, the
//   confirmation's press settles yes or no, and only the matching settled yes can be consumed. An unsent conversation
//   is dropped locally with nothing sent. Asking and consumption wait behind its messages. Refusals leave the row until
//   a fresh read reconciles it. No automatic retry opens a new approval or settles a new yes.
// - Older messages (item 102l-6) are read a page at a time with the owner session of the conversation's shop, from the cursor the
//   screens hand back (the API's `next`, which `open` and each older page give), and nothing read is kept on disk.
// - Nothing typed or answered is kept on disk or in the read of the shop kept for offline use: what this module holds (the
//   conversations' ids, titles and counts) is in memory for this run, and goes when the person signs out. While only a kept read is
//   shown, nothing here is sent or read: the kept read holds no chat.
// - The reach cards' lines (items 102l-3 and 102l-5, docs/connected-chat.md, C; src/jobs/reachMarks.ts) are fields of the message, never
//   part of its words: a message may carry Buddy's note naming the conversations Buddy may reach (`note`, a whole note and nothing
//   else), and words sent on from another conversation carry that conversation's title (`sent_on_from`, posted as `sentOnFrom`). The API
//   gives the model both and keeps the words alone, so it names a new conversation by them and the export holds nothing of ours; the
//   words have all of the 8,000 characters. Reading a conversation back draws a message sent on with its mark in front, from its
//   `sentOnFrom`, and hides the reach block of an answer to a message that carried the note (`noted`), since its card was the place for it.
import { decodeRequest, toKnownRequest } from "@manut/approval-core";
import { HISTORY_VERSION } from "@manut/agent-events";
import { recordDurableThread } from "../../app/durableThreads";
import { dayTime } from "../../app/time";
import { decodeHistoryEntries, historyEntriesToMsgs, type HistoryEntryV1, type HistoryOverlay } from "../historyReader";
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import { maskSecrets } from "../../lib/secrets";
import type { AttachResult, BridgeEvent, Msg, OpResult, ShopRole, ShopRow } from "../../lib/protocol";
import { threadKey, UNKEPT_LINE, type RemovalApproval, type ThreadEvent, type ThreadOpenResult, type ThreadRow } from "../../threads/types";
import { chatTitleProblemWords, chatTitleToSend, maskChatTitle, MAX_CHAT_TITLE } from "../../threads/title";
import { hideReachBlocks } from "../../jobs/reachBlocks";
import { fromChatText, isBuddyNote, isMarkTitle } from "../../jobs/reachMarks";
import { ensureChatCharacterLoaded, getActiveCharacter, getChatCharacter, setChatCharacterId } from "../characters";
import { OpError, UNCONFIRMED } from "../opError";
import { API_ID, characters, ChatPresses, jobGiven, type Asked, type JobGiven, type Refused } from "./chatAsk";
import type { Departure, ShopAnswer } from "./shops";
import { TEAM } from "./view";

/** A message to Buddy (`POST`, exactly `{ text }` for a new conversation or `{ thread, text }`). */
export const CHAT_MESSAGES_PATH = "/v1/chat/messages";
/** The shop's conversations (`GET`), newest written first, at most 500 and Buddy's own 10. */
const CHAT_THREADS_PATH = "/v1/chat/threads";
/** One conversation and its newest messages (`GET`), oldest first. */
const chatThreadPath = (id: string) => `${CHAT_THREADS_PATH}/${encodeURIComponent(id)}`;
/** Opens the exact approval, settles its answer, then consumes its yes (`POST`, exactly `{ id, approval }`). */
export const CHAT_REMOVAL_PATH = "/v1/chat/threads/removal";
export const CHAT_REMOVAL_DECISION_PATH = `${CHAT_REMOVAL_PATH}/decision`;
export const CHAT_REMOVE_PATH = "/v1/chat/threads/remove";
/** Renames one task conversation (`POST`, `{ id, title, expectedShop }`) and one-time auto-title (`POST`, `{ id, expectedShop }`). */
export const CHAT_RENAME_PATH = "/v1/chat/threads/rename";
export const CHAT_TITLE_PATH = "/v1/chat/threads/title";
/** How many older messages a press of Show older reads: the API's own default page, written out so the request says it. */
const OLDER_PAGE = 50;
/** The page of a conversation's messages before `before` (a message id), `GET`, oldest first. */
export const chatOlderPath = (id: string, before: string) => `${chatThreadPath(id)}?before=${encodeURIComponent(before)}&limit=${OLDER_PAGE}`;

/** The API's limits (apps/api chat-store.ts), said in the refusals when its answer does not carry them. */
export const MAX_CHAT_TEXT = 8_000;
const MAX_THREADS = 500;
export const MAX_THREAD_MESSAGES = 1_000;
const MAX_CHATS_MESSAGES = 50_000;
const PER_HOUR = 60;
/** A text file to Manut (item 238d): its words at most 20,000 characters, its name 120, one a message and ten a conversation. */
export const MAX_FILE_CHARS = 20_000;
const MAX_FILE_NAME_CHARS = 120;
const MAX_THREAD_FILES = 10;
const MAX_TASK_FILES = 500;
/** The most files held at once: the composer's own limit (attachFiles.ts), so memory stays bounded whatever a page asks. */
const MAX_HELD_FILES = 20;
/** What a file's name never keeps, since the API's fence names it on one line between double quotes: every control character, line
 *  and paragraph separators, and the double quote, each replaced by what can stand for it. */
const NAME_BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;
/** Names that are pictures or PDFs. Bytes that are none of the four types the API takes (row 238j4) are refused in words with nothing
 *  held, whatever they are called, and a file with such a name is never read as text. */
const NOT_TEXT_NAME = /\.(png|jpe?g|gif|webp|bmp|tiff?|svg|ico|heic|heif|pdf)$/i;
/** What a phone's HEIC is named once it is JPEG (the box converts it before it reaches `attach`), so the name says what is sent. */
const HEIC_NAME = /\.(heic|heif)$/i;
/** The most a picture or a PDF may be, the API's own limit (apps/api chat-files.ts, 3 MiB), read from the base64's length so a larger
 *  one is refused before it is decoded or held. */
const MAX_MEDIA_BYTES = 3 * 1024 * 1024;

/** The four types the API takes, told by the file's first bytes and never by its name or the type a page names (docs/buddy-files.md). */
type MediaType = "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ascii = (b: Uint8Array, at: number, s: string) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
/** The type `bytes` say they are, or null when they are none of the four. PDFs begin `%PDF-1.` or `%PDF-2.`, as the API reads them. */
function mediaTypeOf(b: Uint8Array): MediaType | null {
  if (b.length >= 8 && PNG_SIGNATURE.every((v, i) => b[i] === v)) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "image/webp";
  if (b.length >= 7 && ascii(b, 0, "%PDF-") && (b[5] === 0x31 || b[5] === 0x32) && b[6] === 0x2e) return "application/pdf";
  return null;
}
/** Whether `bytes` are a HEIC or HEIF picture (an `ftyp` box naming one of their brands), which the box converts to JPEG first. */
const isHeic = (b: Uint8Array): boolean => b.length >= 12 && ascii(b, 4, "ftyp") && ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].some((x) => ascii(b, 8, x));

/** What a message carries beside its words: Buddy's two lines and the one file (a text file's words, or a picture's or PDF's bytes). */
type Lines = { note?: string; sentOnFrom?: string; file?: { name: string; text: string } | { name: string; mediaType: MediaType; data: string } };
/** A message's file is let go once it was answered or refused: the message's own reference is cleared and the held copy emptied, so no
 *  bytes outlive the call that carried them (docs/buddy-files.md, "A failed call is not sent again by itself"). */
function spent(file: HeldFile | null, lines: Lines): void {
  delete lines.file;
  if (file && isMedia(file)) file.data = "";
}

/** The bytes of standard base64, or null when it does not read. */
function bytesOf(data_base64: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(data_base64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** A file held for the chat's next message, and the shop it was attached at: a text file's name and words, or a picture's or PDF's
 *  name, type and bytes as base64, exactly as the API will be sent them. The bytes live here only until the message is answered or
 *  refused (`spent`), never on disk. */
type HeldFile = { name: string; shop: string | null } & ({ text: string } | { mediaType: MediaType; data: string });
const isMedia = (f: HeldFile): f is Extract<HeldFile, { mediaType: MediaType }> => "mediaType" in f;

/** A file's name as the API keeps it: one line, no double quote, trimmed, at most 120 characters. Empty when nothing is left. */
function fileNameOf(name: string): string {
  return [...name.replace(NAME_BREAKS, " ").replace(/"/g, "'").trim()].slice(0, MAX_FILE_NAME_CHARS).join("").trim();
}

/** A file's bytes read as UTF-8 text, or null when they are not text: not UTF-8, or holding a NUL byte, as no text file does. */
export function textOf(data_base64: string): string | null {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(data_base64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

/** The API's conversation ids are `cht-` and its own characters. A shape this loose is enough to tell a conversation from a task,
 *  whose ids the API never starts so, and the API checks the id exactly. */
const CHAT_ID = /^cht-[0-9a-z-]{1,60}$/;
export const isChatId = (v: unknown): v is string => typeof v === "string" && CHAT_ID.test(v);
/** The id `thread.create` gives a conversation it prepared and no message has made yet (`chat-new-…`, `create` below). */
const PREPARED_ID = /^chat-new-[0-9a-z-]{1,40}$/;
/** Whether `v` has the shape of a conversation's id, the API's or a prepared one's: a thread of that shape this run does not know is
 *  a conversation that is gone (removed, or the sign-in ended), not the team's work and not something not built yet. */
export const isConversationId = (v: unknown): v is string => isChatId(v) || (typeof v === "string" && PREPARED_ID.test(v));

/** One conversation, as the API answers it (`Thread`), its times in ms. */
export interface ChatThreadView {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  titleCustom?: true;
}

/** One message of a conversation (`Message`), its time in ms. `stopReason` is on Buddy's, as the provider gave it. `sentOnFrom` and
 *  `noted` are on an owner's message only (item 102l-5): the title of the conversation its words were sent on from, and that it went
 *  with Buddy's note (the note itself is not kept). */
export interface ChatMessageView {
  id: string;
  from: "owner" | "buddy";
  text: string;
  at: number;
  stopReason?: string;
  sentOnFrom?: string;
  noted?: true;
  /** An owner's message that carried a text file (item 238d): its name and its length in characters. The words are never sent back
   *  by a read (only an export gives them), so a conversation read back can say which file went with the message and no more. */
  file?: { name: string; chars: number };
  /** On a message of Buddy's that has no words (item 383c1): the message before it was given to a member of the team as this job. */
  job?: { kind: string; member: string; taskId: string };
}

const msOf = (v: unknown): number | null => {
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(ms) ? null : ms;
};
const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

function decodeChatThread(v: unknown): ChatThreadView | null {
  if (!isObj(v) || typeof v.id !== "string" || !API_ID.test(v.id) || typeof v.title !== "string") return null;
  // A companion segment (item 342a) is not a task chat: this build lists no segments, because a send from an earlier one
  // is answered by the live one and would give two rows the same conversation. The mobile companion reads them itself.
  if (v.companion === true) return null;
  const createdAt = msOf(v.createdAt);
  const updatedAt = msOf(v.updatedAt);
  const messageCount = count(v.messageCount);
  if (createdAt === null || updatedAt === null || messageCount === null) return null;
  return { id: v.id, title: v.title, createdAt, updatedAt, messageCount, ...(v.titleCustom === true ? { titleCustom: true as const } : {}) };
}

/** A message of a conversation, or null when its id, author, words or time cannot be read. `sentOnFrom` and `noted` are read strictly and
 *  only on an owner's message: a title that is not text with something in it, a `noted` that is not `true`, and either on Buddy's
 *  message, are left out and the message is still read, as an unknown thing about a message is no reason to lose the message. `job` is
 *  read the same way, and only on a message of Buddy's. */
export function decodeChatMessage(v: unknown): ChatMessageView | null {
  if (!isObj(v) || typeof v.id !== "string" || !API_ID.test(v.id) || (v.from !== "owner" && v.from !== "buddy") || typeof v.text !== "string") return null;
  const at = msOf(v.at);
  if (at === null || (v.stopReason !== undefined && typeof v.stopReason !== "string")) return null;
  const mine = v.from === "owner";
  return {
    id: v.id,
    from: v.from,
    text: v.text,
    at,
    ...(typeof v.stopReason === "string" ? { stopReason: v.stopReason } : {}),
    ...(mine && typeof v.sentOnFrom === "string" && v.sentOnFrom.trim() !== "" ? { sentOnFrom: v.sentOnFrom } : {}),
    ...(mine && v.noted === true ? { noted: true as const } : {}),
    ...(mine && keptFile(v.file) ? { file: keptFile(v.file)! } : {}),
    ...(!mine && keptJob(v.job) ? { job: keptJob(v.job)! } : {}),
  };
}

/** The `job` of a message of Buddy's as `{ kind, member, taskId }`, or null when it is not that: codes and an id of the shapes the API
 *  gives them, since the id is asked for again when the person opens the job. A field this build does not know is not taken along. */
function keptJob(v: unknown): NonNullable<ChatMessageView["job"]> | null {
  const job = jobGiven(v);
  return job && isObj(v) && typeof v.taskId === "string" && API_ID.test(v.taskId) ? { ...job, taskId: v.taskId } : null;
}

/** The `file` of an owner's message as `{ name, chars }`, or null when it is not exactly that: a name that is not text with something
 *  in it, or a length that is not a whole, non-negative number. Like `sentOnFrom`, an unreadable one is left out and the message stays. */
function keptFile(v: unknown): { name: string; chars: number } | null {
  if (!isObj(v) || typeof v.name !== "string" || v.name.trim() === "") return null;
  const chars = count(v.chars);
  return chars === null ? null : { name: v.name, chars };
}

/** The shop's conversations (`GET /v1/chat/threads`), each one this build can read, in the API's order; null when the answer is no
 *  list. One it cannot read is left out rather than guessed, as a sign-in the vault lists is. */
export function decodeChatThreads(json: unknown): ChatThreadView[] | null {
  if (!isObj(json) || !Array.isArray(json.threads)) return null;
  return json.threads.map(decodeChatThread).filter((x): x is ChatThreadView => x !== null);
}

/** What a message came to (`POST /v1/chat/messages`): the conversation, the owner's message as kept and Buddy's answer; null when
 *  this build cannot read it whole. `costSatang` is what the answer's model call cost in whole satang (item 247), there only when
 *  the API gave a whole, non-negative number: a cost it cannot read is left out, and never stops the answer from showing. */
export function decodeExchange(json: unknown): { thread: ChatThreadView; message: ChatMessageView; answer: ChatMessageView; costSatang?: number } | null {
  if (!isObj(json)) return null;
  const thread = decodeChatThread(json.thread);
  const message = decodeChatMessage(json.message);
  const answer = decodeChatMessage(json.answer);
  if (!thread || !message || !answer || message.from !== "owner" || answer.from !== "buddy") return null;
  const cost = json.costSatang;
  return { thread, message, answer, ...(typeof cost === "number" && Number.isSafeInteger(cost) && cost >= 0 ? { costSatang: cost } : {}) };
}

/** One conversation and a page of its messages (`GET /v1/chat/threads/{id}`), or null when any of it cannot be read: a conversation with a
 *  message left out would not be the conversation. `next` is the id the page before this one is asked with, null at the first message;
 *  an answer with no `next`, or one that is not a message id, is not read as the end of the conversation, which would hide its older
 *  messages without saying so. */
export function decodeChatPage(json: unknown): { thread: ChatThreadView; messages: ChatMessageView[]; entries?: HistoryEntryV1[]; next: string | null } | null {
  if (!isObj(json) || !Array.isArray(json.messages)) return null;
  const thread = decodeChatThread(json.thread);
  const messages = json.messages.map(decodeChatMessage);
  const next = json.next === null ? null : typeof json.next === "string" && API_ID.test(json.next) ? json.next : undefined;
  if (!thread || next === undefined || !messages.every((m): m is ChatMessageView => m !== null)) return null;
  if (json.entries !== undefined) {
    const entries = decodeHistoryEntries(json.entries);
    if (!entries) return null;
    return { thread, messages, entries, next };
  }
  return { thread, messages, next };
}

/** What a removal came to (`POST /v1/chat/threads/remove`): the API answers `{ id }`, the conversation it deleted. Anything else is
 *  not read as a removal, so the person is never told it worked on an answer that does not say so. */
export function removed(json: unknown, api: string): boolean {
  return isObj(json) && json.id === api;
}

/** Buddy's words as the chat shows them: an answer the provider refused with nothing said says so, and one stopped, timed out,
 *  interrupted, errored, or cut at its length says that too, so an incomplete or empty answer is never taken for Buddy's whole word. */
export function answerText(m: Pick<ChatMessageView, "text" | "stopReason">): string {
  if (m.stopReason === "refusal" && m.text.trim() === "") return t("rt.chat.answerRefused");
  if (m.stopReason === "max_tokens") return `${m.text}\n\n${t("rt.chat.answerCut")}`;
  const noteKey =
    m.stopReason === "stopped"
      ? "rt.chat.answerStopped"
      : m.stopReason === "stream_timeout"
        ? "rt.chat.answerTimedOut"
        : m.stopReason === "cut"
          ? "rt.chat.answerInterrupted"
          : m.stopReason === "stream_error"
            ? "rt.chat.answerStreamError"
            : null;
  if (noteKey !== null) {
    const note = t(noteKey);
    return m.text.trim() === "" ? note : `${m.text}\n\n${note}`;
  }
  return m.text;
}

/** What the module needs of the host: the shops of the latest read, each shop's own session, and the host's events. */
export interface ChatLink {
  /** Throws `offline` while only a kept read of the shop is shown. */
  live(): void;
  /** Whether the person is in any shop. */
  inShops(): boolean;
  /** The shop the switcher shows, or null while the person is in none. */
  viewing(): string | null;
  /** One of the person's shops, as the latest read lists it; undefined when it is not one of theirs. */
  shopRow(shop: string): ShopRow | undefined;
  /** The person's role at `shop` now. */
  roleAt(shop: string): ShopRole | undefined;
  read(shop: string, path: string): Promise<ShopAnswer>;
  write(shop: string, path: string, body: unknown): Promise<ShopAnswer>;
  /** The person's place in `shop` ended: the host says so, and this is what the op is refused with. */
  departed(shop: string, departure: Departure): OpError;
  emit(ev: BridgeEvent | ThreadEvent): void;
  now(): number;
  wait(ms: number): Promise<void>;
  /** Reads the team's work again, as something new is in it. Nothing waits for it, and one that fails is made up for by the next. */
  readAgain(): void;
  /** What the person reads for a member of `shop`'s team, by the API's id. */
  called(shop: string, member: string): string;
}

/** A conversation this run knows: what the screens call it (`id`: the API's own id, or for one `thread.create` prepared, an id of
 *  this run's that names it until the app starts again), the shop it is of, and the API's id once a message made it. */
interface Conversation {
  id: string;
  shop: string;
  api: string | null;
  title: string;
  /** The owner renamed this conversation by hand (item 366): an auto-generated title never replaces it. */
  titleCustom?: boolean;
  /** An auto-generated title was already attempted once for this conversation. */
  titleGenerated?: boolean;
  /** Monotonic version bumped on every local rename or applied auto-title so a stale list read cannot revert it. */
  titleVer: number;
  /** ms */
  createdAt: number;
  updatedAt: number;
  count: number;
  /** Server message ids already observed on this conversation, so lost-reply recovery never false-matches older turns (item 383j). */
  knownIds: Set<string>;
  /** the store's own key for a conversation it asked to make, so asking twice gives the same one */
  key: string | null;
}

/** Buddy's main chat: the shop it was opened for (null while the person was in none) and the conversation its messages go to, which
 *  its first message makes. `opened` is false for a chat sent to without being opened, which follows the shop the switcher shows until it
 *  is opened. */
interface MainChat {
  shop: string | null;
  api: string | null;
  opened: boolean;
  knownIds: Set<string>;
}

const MAX_KNOWN_IDS = 200;
const MAX_RECOVER_CANDIDATES = 3;
const RECOVER_CLOCK_SKEW_MS = 5_000;

function rememberIds(set: Set<string>, ids: readonly string[]): void {
  for (const id of ids) {
    if (set.has(id)) continue;
    set.add(id);
    if (set.size > MAX_KNOWN_IDS) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
  }
}

function findRecoveredExchange(
  page: { thread: ChatThreadView; messages: ChatMessageView[] },
  text: string,
  lines: Lines,
  since: number,
  beforeIds: ReadonlySet<string>,
  beforeCount: number,
): { thread: ChatThreadView; message: ChatMessageView; answer: ChatMessageView } | null {
  // Media messages do not carry media metadata in `decodeChatMessage` yet: fail closed rather than risking matching plain text.
  if (lines.file && "mediaType" in lines.file) return null;
  if (beforeIds.size === 0 && beforeCount > 0 && page.thread.messageCount <= beforeCount) return null;
  const expected = new Set([text.trim(), maskSecrets(text).trim()]);
  for (let i = page.messages.length - 1; i >= 0; i -= 1) {
    const m = page.messages[i];
    if (m.from !== "owner") continue;
    if (beforeIds.has(m.id)) continue;
    if (beforeIds.size === 0 && m.at < since - RECOVER_CLOCK_SKEW_MS) continue;
    if (!expected.has(m.text.trim())) continue;
    if ((lines.sentOnFrom ?? undefined) !== (m.sentOnFrom ?? undefined)) continue;
    if (lines.file) {
      if (m.file?.name !== lines.file.name) continue;
    } else if (m.file !== undefined) {
      continue;
    }
    const answer = page.messages[i + 1];
    if (!answer || answer.from !== "buddy" || answer.job) continue;
    return { thread: page.thread, message: m, answer };
  }
  return null;
}

/** Where a message goes: Buddy's main chat, or one conversation. */
type Target = { main: MainChat; conv?: undefined } | { conv: Conversation; main?: undefined };
/** The API's id of the conversation a chat goes on in, or null while no message has made one. */
const apiOf = (target: Target): string | null => (target.main ? target.main.api : target.conv.api);

/** What a message was sent under, for every wait after that to be compared with: how often this run had forgotten its chats (a sign-out),
 *  and how often another workspace had been shown. */
type Sent = { forgotten: number; moves: number };

/** Words that were read as a request first and are Buddy's to answer: the press they were read under, when they were, and what that cost. */
type ReadFirst = Extract<Asked, { kind: "talk" }>;
type Given = Extract<Asked, { kind: "given" }>;
type SendResult = OpResult<"chat.send">;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Buddy's chat over `link`: one per host. */
export class BuddyChat {
  private main: MainChat | null = null;
  private readonly removals = new Map<string, { approval: RemovalApproval; conv: Conversation; shop: ShopRow }>();
  /** Every conversation this run knows, by the id the screens call it. */
  private readonly convs = new Map<string, Conversation>();
  /** The id the screens call a conversation, by the API's id. */
  private readonly byApi = new Map<string, string>();
  /** The last message of each chat on its way, so the next one waits for it (`inTurn`). */
  private readonly turns = new WeakMap<object, Promise<unknown>>();
  private made = 0;
  /** Text files attached for the next message (item 238d), by the id `attach` answered, in memory only, and how many were attached. */
  private readonly held = new Map<string, HeldFile>();
  private filed = 0;
  /** How many messages Buddy's main chat has sent this run, so opening it can tell one sent while it was opening (`openingMark`). */
  private mainSent = 0;
  /** The API's ids of the conversations removed this run. A read of the list that was on its way when one was removed may still name
   *  it, and must not bring it back into the list; the ids are never reused, so keeping them for the run is safe. */
  private readonly gone = new Set<string>();
  /** Shops whose thread list has been loaded at least once in this run, so `beforeThreads` is complete for new-chat recovery (item 383j). */
  private readonly listedShops = new Set<string>();
  /** Monotonic counter incremented on every title change so stale list reads do not overwrite newer renames (Rule 1). */
  private titleGen = 0;
  /** Monotonic counter incremented on `forget()` (sign-out or stop) so in-flight messages, renames or title calls drop cleanly. */
  private forgottenGen = 0;
  /** How often the switcher has moved to another workspace: the main chat an answer was asked in is no longer the one shown after it. */
  private moves = 0;
  /** The presses of Send whose words are read as a request for the team (item 383c3c). */
  private readonly presses: ChatPresses;

  constructor(private readonly link: ChatLink) {
    this.presses = new ChatPresses(link);
  }

  /** Whether `id` names a conversation this run knows. */
  knows(id: unknown): id is string {
    return typeof id === "string" && this.convs.has(id);
  }

  /** A conversation the API keeps, for a chat link (gap-share-chat, src/runtime/http/chatLinks.ts): its shop, the API's id, its title
   *  and how many messages it holds. Null for one this run does not know, and for one whose first message has not made it yet: the
   *  API has nothing of it to copy. */
  shareTarget(id: string): { shop: string; api: string; title: string; messages: number } | null {
    const conv = this.convs.get(id);
    if (!conv || conv.api === null) return null;
    return { shop: conv.shop, api: conv.api, title: conv.title, messages: conv.count };
  }

  /** Taken when `chat.open` of Buddy's main chat starts, and handed back to `opened` once the shop's read it waits for is done. */
  openingMark(): number {
    return this.mainSent;
  }

  /** Buddy's main chat was opened, for the shop the switcher shows now: its next message starts a new conversation there, as the chat
   *  the person sees holds none of an earlier one (its earlier conversation is listed with the others). `mark` (`openingMark`, taken
   *  when the opening started): a message the person sent while the chat was opening already went, or is going, to a conversation of
   *  the chat being opened, which goes on with it; starting another then would split what they wrote in two (item 102l-3 found it). */
  opened(mark?: number): void {
    if (mark !== undefined && mark !== this.mainSent && this.main) {
      this.main.opened = true;
      return;
    }
    this.main = { shop: this.link.viewing(), api: null, opened: true, knownIds: new Set() };
  }

  /** Forgets everything: the person signed out, or the host stopped. */
  forget(): void {
    this.forgottenGen += 1;
    this.presses.forget();
    this.held.clear();
    this.removals.clear();
    this.main = null;
    this.convs.clear();
    this.byApi.clear();
    this.gone.clear();
    this.listedShops.clear();
  }

  /** `chat.send` to Buddy: one message, posted once with the owner session of the chat's shop, and Buddy's answer as one turn. `note`:
   *  Buddy's note naming the conversations it may reach (item 102l-3), and `sent_on_from`: the title of the conversation the words were
   *  sent on from (item 102l-5). Each is posted as a field of its own, `note` and `sentOnFrom`, and never joined to the words, which have
   *  all 8,000 characters; anything the API would refuse of either (a note that is not whole, a title it would not keep) is refused with
   *  nothing sent. `may_give`: the person typed the words for Buddy, so they are read as a request for the team first (`asked`). */
  async send(p: { text?: unknown; session?: unknown; note?: unknown; sent_on_from?: unknown; files?: unknown; may_give?: unknown }): Promise<SendResult> {
    // Every held file goes with this send, whatever it comes to: posted with the message, or dropped with its refusal, so a file is
    // never posted twice nor waits for a message it was not attached to.
    const file = this.takeFile(p.files);
    this.link.live();
    const target = this.target(p.session);
    const shop = this.owned(target.main ? target.main.shop : target.conv.shop);
    if (p.note !== undefined && !isBuddyNote(p.note)) throw new OpError("invalid_request", t("rt.chat.refused"));
    if (p.sent_on_from !== undefined && !isMarkTitle(p.sent_on_from)) throw new OpError("invalid_request", t("rt.chat.refused"));
    if (file && file.shop !== shop.id) throw new OpError("file_gone", t("rt.chat.fileGone"));
    const lines: Lines = { ...(p.note !== undefined ? { note: p.note } : {}), ...(p.sent_on_from !== undefined ? { sentOnFrom: p.sent_on_from.trim() } : {}),
      ...(file ? { file: isMedia(file) ? { name: file.name, mediaType: file.mediaType, data: file.data } : { name: file.name, text: file.text } } : {}) };
    const text = this.words(p.text);
    if (target.main) this.mainSent += 1;
    const sent: Sent = { forgotten: this.forgottenGen, moves: this.moves };
    // A request is only ever the person's own words, with nothing of another chat's or of a file's beside them.
    const mayGive = p.may_give === true && !file && p.sent_on_from === undefined;
    return this.inTurn(target.main ?? target.conv, async () => {
      // It may have waited for the answers before it, and the person may have signed out, gone offline or lost the workspace meanwhile.
      this.stillTheirs(sent, shop.id);
      if (target.conv) {
        await ensureChatCharacterLoaded(shop.id, threadKey(TEAM, target.conv.id));
        this.stillTheirs(sent, shop.id);
      }
      // Words for a character are answered by that character, and give nobody else work.
      const asks = mayGive && !this.characterFor(shop.id, target) && this.presses.takes(shop.id, text);
      return asks ? this.asked(shop, target, text, lines, sent) : this.post(shop, target, text, lines, sent, this.link.now());
    }).finally(() => spent(file, lines));
  }

  /** The words read as a request for the team, and what comes of that: a member has the work, or the words go on to Buddy as a message, or
   *  neither, and the person is told why. */
  private async asked(shop: ShopRow, target: Target, text: string, lines: Lines, sent: Sent): Promise<SendResult> {
    const since = this.link.now();
    const look = () => {
      this.notForgotten(sent);
      try {
        this.stillTheirs(sent, shop.id);
        return true;
      } catch {
        return false;
      }
    };
    const end = await this.presses.ask({ shop: shop.id, words: text, thread: apiOf(target), look });
    switch (end.kind) {
      case "given":
        return this.gave(shop, target, end, sent);
      case "talk":
        // the reading took a while
        this.stillTheirs(sent, shop.id);
        return this.post(shop, target, text, lines, sent, since, end);
      case "refused":
        throw this.notStarted(shop, end.code, end.job);
      case "stopped":
        throw this.refusal(end.answer, shop, "send", end.unsent);
      case "unknown":
        throw new OpError(UNCONFIRMED, t("rt.chat.askUnknown"));
    }
  }

  /** `chat.attach` for Manut on Connected (items 238d and 238j4): a file held in memory for the chat's next message, and its id, which that
   *  message's `chat.send` names in `files`. A picture or a PDF is told by its first bytes alone (PNG, JPEG, WebP, PDF), never by its name
   *  or the `kind` a page names; a phone's HEIC is converted to JPEG by the box before it gets here, so HEIC bytes that do arrive are
   *  refused in words. What the API would refuse is refused here with nothing held: a picture or PDF of another type (SVG and GIF
   *  included), one over 3 MiB, bytes that are not UTF-8 text, no words, more than 20,000 characters, or a name with nothing in it. The
   *  pixels' size and a PDF's pages are the API's to read, and its refusals are said in words by `refusal`. Nothing is sent or kept on
   *  disk; a text file's words never go in the message's text, so they take none of the owner's 8,000 characters. */
  attach(p: { kind?: unknown; name?: unknown; data_base64?: unknown }): AttachResult {
    this.link.live();
    const shop = this.owned(this.link.viewing());
    const raw = typeof p.name === "string" ? p.name : "";
    const name = fileNameOf(raw);
    const data = typeof p.data_base64 === "string" ? p.data_base64 : null;
    // the size is read from the base64's length, so a file past the limit is never decoded
    if (data !== null && Math.floor((data.length * 3) / 4) > MAX_MEDIA_BYTES + 2) throw new OpError("file_too_big", t("rt.chat.mediaTooBig", { max: MAX_MEDIA_BYTES / 1024 / 1024 }));
    const bytes = data === null ? null : bytesOf(data);
    const mediaType = bytes ? mediaTypeOf(bytes) : null;
    if (bytes && mediaType) {
      if (!name) throw new OpError("not_text", t("rt.chat.fileNotText", { name: raw }));
      if (bytes.length > MAX_MEDIA_BYTES) throw new OpError("file_too_big", t("rt.chat.mediaTooBig", { max: MAX_MEDIA_BYTES / 1024 / 1024 }));
      if (this.held.size >= MAX_HELD_FILES) throw new OpError("files_full", t("rt.chat.oneFile"));
      // a HEIC the box made JPEG keeps the person's name, said as a JPEG
      const shown = mediaType === "image/jpeg" ? name.replace(HEIC_NAME, ".jpg") : name;
      return this.hold({ name: shown, mediaType, data: data!, shop: shop.id }, mediaType === "application/pdf" ? "pdf" : "image");
    }
    if (bytes && isHeic(bytes)) throw new OpError("not_text", t("rt.chat.fileHeic", { name: raw }));
    if (p.kind !== "file" || NOT_TEXT_NAME.test(raw.trim())) throw new OpError("not_text", t("rt.chat.fileNotText", { name: raw }));
    const text = data !== null ? textOf(data) : null;
    if (text === null || !name) throw new OpError("not_text", t("rt.chat.fileNotText", { name: raw }));
    if (!text.trim()) throw new OpError("invalid_file", t("rt.chat.fileEmpty", { name }));
    if (characters(text) > MAX_FILE_CHARS) throw new OpError("file_too_long", t("rt.chat.fileTooLong", { max: MAX_FILE_CHARS }));
    if (this.held.size >= MAX_HELD_FILES) throw new OpError("files_full", t("rt.chat.oneFile"));
    return this.hold({ name, text, shop: shop.id }, "file");
  }

  /** Holds `file` for the next message and answers its id; what the screens are told of it is its name, never its bytes. */
  private hold(file: HeldFile, kind: AttachResult["kind"]): AttachResult {
    this.filed += 1;
    const id = `file-${this.link.now().toString(36)}-${this.filed}`;
    this.held.set(id, file);
    return { kind, name: file.name, text: file.name, ref_text: "", id };
  }

  /** Another workspace is shown from now on. Every held file is dropped, so none of them goes to a chat it was not attached for, and an
   *  answer still on its way to the main chat no longer has that chat to be shown in (`placeOf`), even once its workspace is back. */
  shopMoved(): void {
    this.moves += 1;
    this.held.clear();
  }

  /** `thread.create` for Buddy: a conversation prepared here, for the shop the switcher shows, with nothing sent. The API makes a
   *  conversation only with its first message (there is no route that makes an empty one, and a model call needs a message), and
   *  the store asks for the conversation before the person has typed anything, so its first message makes it (`post`). */
  create(p: { title?: unknown; key?: unknown }): ThreadRow & { model: string; provider: string; reasoning: string } {
    this.link.live();
    const shop = this.owned(this.link.viewing());
    const key = typeof p.key === "string" ? p.key : null;
    let conv = key === null ? undefined : [...this.convs.values()].find((c) => c.key === key && c.shop === shop.id);
    if (!conv) {
      const now = this.link.now();
      this.made += 1;
      const title = typeof p.title === "string" ? p.title.trim() : "";
      conv = { id: `chat-new-${now.toString(36)}-${this.made}`, shop: shop.id, api: null, title, ...(title ? { titleCustom: true } : {}), titleVer: 0, createdAt: now, updatedAt: now, count: 0, knownIds: new Set(), key };
      this.convs.set(conv.id, conv);
    }
    return { ...rowOf(conv), model: "", provider: "", reasoning: "" };
  }

  /** The conversations of the shop the switcher shows, as Buddy's threads beside its tasks, for a shop the person owns: read from
   *  the API each time the list is asked for, with the prepared ones not sent to yet. A read that fails lists what this run last
   *  knew of them, so a slow or failing chat never hides a conversation; nothing is listed while only a kept read is shown. */
  async rows(): Promise<ThreadRow[]> {
    const shop = this.link.viewing();
    if (shop === null || this.link.roleAt(shop) !== "owner") return [];
    try {
      this.link.live();
    } catch {
      return [];
    }
    // The conversations the API had made before this read went out: only these can be gone from what it lists. One a message made
    // while the read was on its way may be missing from an answer the API gave before it, and is kept.
    const before = new Set([...this.convs.values()].filter((c) => c.shop === shop && c.api !== null).map((c) => c.api));
    const beforeTitleGen = this.titleGen;
    const answer = await this.link.read(shop, CHAT_THREADS_PATH);
    const views = answer.kind === "ok" ? decodeChatThreads(answer.json) : null;
    if (answer.kind === "left") {
      this.link.departed(shop, answer.departure);
      return [];
    }
    if (views) {
      this.listedShops.add(shop);
      const listed = new Set(views.map((v) => v.id));
      // one removed elsewhere is gone here too; a prepared one has nothing to be listed yet
      // (a Map's own iteration goes on safely past an entry deleted under it)
      for (const conv of this.convs.values()) if (conv.shop === shop && conv.api !== null && before.has(conv.api) && !listed.has(conv.api)) this.drop(conv);
      for (const view of views) {
        // one removed while the read was on its way is not brought back by an answer from before the removal
        if (this.gone.has(view.id)) continue;
        // what a message answered while the read was on its way said of a conversation is newer than the read, and stays
        const known = this.convs.get(this.byApi.get(view.id) ?? view.id);
        if (!known || known.updatedAt <= view.updatedAt) {
          // A rename that finished after this read started stays ahead of the stale title in the read (Rule 1).
          const keepLocalTitle = !!known && known.titleVer > beforeTitleGen;
          this.remember(shop, keepLocalTitle ? { ...view, title: known.title, ...(known.titleCustom ? { titleCustom: true as const } : {}) } : view);
        }
      }
    }
    return [...this.convs.values()].filter((c) => c.shop === shop).map(rowOf);
  }

  /** `thread.open` of a conversation: its newest messages, oldest first, read with the owner session of its shop. A prepared one has
   *  none yet, and nothing is read for it. */
  async open(id: string): Promise<ThreadOpenResult> {
    this.link.live();
    const known = this.convs.get(id);
    const shop = this.owned(known ? known.shop : this.link.viewing());
    const api = known ? known.api : id;
    if (api === null) return openOf(known!, []);
    const answer = await this.link.read(shop.id, chatThreadPath(api));
    if (answer.kind !== "ok") {
      if (answer.kind === "refused" && answer.code === "thread_not_found" && known) this.drop(known);
      throw this.refusal(answer, shop, "read");
    }
    const page = decodeChatPage(answer.json);
    if (!page) throw new OpError("unavailable", t("rt.chat.unreadable"));
    const conv = this.remember(shop.id, page.thread, known?.id);
    rememberIds(conv.knownIds, page.messages.map((m) => m.id));
    return openOf(conv, page.messages, page.next, page.entries);
  }

  /** `thread.older` of a conversation: the messages before `before` (the cursor `open` or the last older page gave), a page of
   *  `OLDER_PAGE`, oldest first and drawn as `open` draws them, with the cursor for the page before them (null at the first message).
   *  Read with the owner session of the conversation's shop, the one it was listed or made for, whichever the switcher shows by now. A
   *  conversation this run does not know is refused: it was never opened here, so there is no cursor to read from. Nothing is kept. */
  async older(id: string, before: unknown): Promise<{ messages: ThreadOpenResult["messages"]; older: string | null }> {
    this.link.live();
    const known = this.convs.get(id);
    if (!known) throw new OpError("not_found", t("rt.notFound"));
    const shop = this.owned(known.shop);
    // a conversation not made yet has no messages, so no older ones: only a cursor this build was given is read from
    if (known.api === null || typeof before !== "string" || !API_ID.test(before)) throw new OpError("invalid_request", t("rt.unavailable"));
    const answer = await this.link.read(shop.id, chatOlderPath(known.api, before));
    if (answer.kind !== "ok") {
      if (answer.kind === "refused" && answer.code === "thread_not_found") this.drop(known);
      throw this.refusal(answer, shop, "read");
    }
    const page = decodeChatPage(answer.json);
    if (!page) throw new OpError("unavailable", t("rt.chat.unreadable"));
    return { messages: shownMessages(known.api, page.messages, page.entries), older: page.next };
  }

  /** Opens a request naming the displayed conversation. No answer is chosen until the confirmation's press. */
  async askRemoval(id: string, title: string): Promise<{ approval: RemovalApproval | null }> {
    this.link.live();
    const conv = this.convs.get(id);
    if (!conv) throw new OpError("not_found", t("rt.notFound"));
    return this.inTurn(conv, async () => {
      const shop = this.owned(conv.shop, "rt.chat.removeOwnerOnly");
      if (conv.api === null) return { approval: null };
      const answer = await this.link.write(shop.id, CHAT_REMOVAL_PATH, { id: conv.api, title });
      if (answer.kind !== "ok") throw this.refusal(answer, shop, "remove");
      const wire = isObj(answer.json) ? decodeRequest(answer.json.request) : null;
      const request = wire ? toKnownRequest(wire) : null;
      const detail = request?.detail;
      if (!request || !API_ID.test(request.id) || request.expiresAt === undefined || request.kind !== "command" || !isObj(detail) || detail.action !== "chat.thread.remove" ||
          detail.tenant !== conv.shop || detail.threadId !== conv.api || detail.title !== title ||
          !request.options.some(o => o.id === "remove" && o.effect === "approve") ||
          !request.options.some(o => o.id === "keep" && o.effect === "decline")) throw new OpError("unavailable", t("rt.chat.unreadable"));
      const approval = { id: request.id, revision: request.revision };
      this.removals.set(approval.id, { approval, conv, shop });
      return { approval };
    });
  }

  async decideRemoval(id: string, approval: RemovalApproval, approve: boolean): Promise<{ settled: true }> {
    this.link.live();
    if (!isObj(approval) || typeof approval.id !== "string" || !Number.isSafeInteger(approval.revision)) throw new OpError("approval_mismatch", t("rt.chat.removeApproval"));
    const held = this.removals.get(approval.id);
    if (!held || held.conv.id !== id || held.approval.revision !== approval.revision) throw new OpError("approval_mismatch", t("rt.chat.removeApproval"));
    const shop = this.owned(held.shop.id, "rt.chat.removeOwnerOnly");
    const answer = await this.link.write(shop.id, CHAT_REMOVAL_DECISION_PATH, { approval: approval.id, seenRevision: approval.revision, approve });
    if (answer.kind !== "ok") throw this.refusal(answer, shop, "remove");
    const d = isObj(answer.json) ? answer.json.decision : null;
    if (!isObj(d) || d.requestId !== approval.id || d.seenRevision !== approval.revision || d.optionId !== (approve ? "remove" : "keep") || d.role !== "owner") throw new OpError("unavailable", t("rt.chat.unreadable"));
    if (!approve) this.removals.delete(approval.id);
    return { settled: true };
  }

  async remove(id: string, approval?: string): Promise<{ thread: string; archived: boolean }> {
    this.link.live();
    const conv = this.convs.get(id);
    if (!conv) throw new OpError("not_found", t("rt.notFound"));
    return this.inTurn(conv, () => this.erase(conv, approval));
  }

  /** `thread.rename` for a conversation with Manut (item 366): validates and trims before sending, checks workspace scope,
   *  posts to `POST /v1/chat/threads/rename` with `expectedShop`, and keeps the old title untouched on any refusal (Rule 2). */
  async rename(id: string, rawTitle: unknown, expectedShop?: string): Promise<{ thread: string; title: string }> {
    this.link.live();
    const conv = this.convs.get(id);
    if (!conv) throw new OpError("not_found", t("rt.notFound"));
    if (typeof expectedShop === "string" && expectedShop !== conv.shop) throw new OpError("shop_moved", t("team.shopMoved"));
    const checked = chatTitleToSend(rawTitle);
    if (!checked.ok) throw new OpError(checked.code === "too_long" ? "title_too_long" : "invalid_title", chatTitleProblemWords(checked.code));
    this.owned(conv.shop, "rt.chat.renameOwnerOnly");
    return this.inTurn(conv, async () => {
      this.link.live();
      if (typeof expectedShop === "string" && expectedShop !== conv.shop) throw new OpError("shop_moved", t("team.shopMoved"));
      const shop = this.owned(conv.shop, "rt.chat.renameOwnerOnly");
      const forgot = this.forgottenGen;
      if (conv.api === null) {
        const masked = maskChatTitle(checked.title);
        if (!masked) throw new OpError("invalid_title", chatTitleProblemWords("empty"));
        conv.title = masked;
        conv.titleCustom = true;
        conv.titleVer = ++this.titleGen;
        this.link.emit({ event: "thread.renamed", bot: TEAM, thread: conv.id, title: conv.title });
        return { thread: conv.id, title: conv.title };
      }
      const answer = await this.link.write(shop.id, CHAT_RENAME_PATH, { id: conv.api, title: checked.title, expectedShop: shop.id });
      if (this.forgottenGen !== forgot || this.convs.get(conv.id) !== conv) throw new OpError("signed_out", t("rt.signedOut"));
      if (answer.kind !== "ok") {
        if (answer.kind === "refused" && answer.code === "thread_not_found") this.drop(conv);
        throw this.refusal(answer, shop, "rename");
      }
      const updated = isObj(answer.json) ? decodeChatThread(answer.json.thread) : null;
      if (!updated) throw new OpError("unavailable", t("rt.chat.unreadable"));
      conv.title = updated.title;
      conv.titleCustom = true;
      conv.titleVer = ++this.titleGen;
      this.link.emit({ event: "thread.renamed", bot: TEAM, thread: conv.id, title: conv.title });
      return { thread: conv.id, title: conv.title };
    });
  }

  /** `thread.auto_title` for a newly created conversation with Manut (item 366): asks `POST /v1/chat/threads/title` once
   *  to replace the initial first-words title with a model-written short title, never overwriting a manual rename and
   *  falling back quietly to the initial title on any refusal or failure. */
  async autoTitle(id: string, expectedShop?: string): Promise<{ thread: string; title: string; generated: boolean }> {
    const conv = this.convs.get(id);
    if (!conv || conv.api === null || conv.titleCustom || conv.titleGenerated) {
      return { thread: id, title: conv?.title ?? "", generated: false };
    }
    if (conv.count > 2) {
      conv.titleGenerated = true;
      return { thread: conv.id, title: conv.title, generated: false };
    }
    if (typeof expectedShop === "string" && expectedShop !== conv.shop) return { thread: id, title: conv.title, generated: false };
    try {
      this.link.live();
      const shop = this.owned(conv.shop, "rt.chat.renameOwnerOnly");
      conv.titleGenerated = true;
      const forgot = this.forgottenGen;
      const ver = conv.titleVer;
      const apiId = conv.api;
      const answer = await this.link.write(shop.id, CHAT_TITLE_PATH, { id: apiId, expectedShop: shop.id });
      if (this.forgottenGen !== forgot || this.convs.get(conv.id) !== conv || conv.titleCustom || conv.titleVer !== ver) {
        return { thread: conv.id, title: conv.title, generated: false };
      }
      if (answer.kind !== "ok" || !isObj(answer.json) || answer.json.generated !== true) {
        return { thread: conv.id, title: conv.title, generated: false };
      }
      const updated = decodeChatThread(answer.json.thread);
      if (!updated || !updated.title) return { thread: conv.id, title: conv.title, generated: false };
      conv.title = updated.title;
      conv.titleVer = ++this.titleGen;
      this.link.emit({ event: "thread.renamed", bot: TEAM, thread: conv.id, title: conv.title });
      return { thread: conv.id, title: conv.title, generated: true };
    } catch {
      return { thread: conv.id, title: conv.title, generated: false };
    }
  }

  /** Registers a new chat created by an accepted Manut suggestion (`POST /v1/chat/suggestions/accept`, item 383e) so
   *  `thread.open` can open it immediately and Recents lists it while viewing `shop`. Returns its thread id, or null. */
  acceptThread(shop: string, threadJson: unknown): string | null {
    const view = decodeChatThread(threadJson);
    if (!view || this.gone.has(view.id)) return null;
    const isNew = !this.byApi.has(view.id);
    const conv = this.remember(shop, view);
    conv.titleGenerated = true;
    if (isNew && this.link.viewing() === shop) {
      this.toldOf(conv, { bot: TEAM, session: conv.id });
    }
    return conv.id;
  }

  // ---- inside ------------------------------------------------------------------------------------------------------

  /** Resolves the loaded character id for `target` in `shopId` so wire payloads and `may_give` routing always match `CharacterPill` (item 383m). */
  private characterFor(shopId: string, target: Target): string | null {
    return target.conv
      ? (getChatCharacter(shopId, threadKey(TEAM, target.conv.id))?.id ?? null)
      : (getActiveCharacter(shopId)?.id ?? null);
  }

  /** Where a message with `session` goes: no session is Buddy's main chat, and any other must be a conversation this run knows. */
  private target(session: unknown): Target {
    if (session === undefined || session === null) {
      const viewing = this.link.viewing();
      // A chat never opened is the one the person sees: the shop the switcher shows. Once opened, it is the shop it was opened for.
      if (!this.main || (!this.main.opened && this.main.shop !== viewing)) this.main = { shop: viewing, api: null, opened: false, knownIds: new Set() };
      return { main: this.main };
    }
    const conv = typeof session === "string" ? this.convs.get(session) : undefined;
    if (!conv) throw new OpError("not_found", t("rt.notFound"));
    return { conv };
  }

  /** The shop a chat is of, checked here with nothing sent: one of the person's shops, which they own. `words` is what a helper's
   *  shop is refused with: a message, a rename and a removal say it differently. */
  private owned(shop: string | null, words: "rt.chat.ownerOnly" | "rt.chat.removeOwnerOnly" | "rt.chat.renameOwnerOnly" = "rt.chat.ownerOnly"): ShopRow {
    if (shop === null || !this.link.inShops()) throw new OpError("no_shop", t("rt.chat.noShop"));
    const row = this.link.shopRow(shop);
    if (!row) throw new OpError("not_found", t("rt.notFound"));
    if (this.link.roleAt(shop) !== "owner") throw new OpError("owner_only", t(words, { owner: row.owner, shop: row.name }));
    return row;
  }

  /** A message's words, trimmed as the API keeps them; what the API would refuse is refused here first. The note and the mark's title are
   *  fields of their own and take no room from them. */
  private words(v: unknown): string {
    const text = typeof v === "string" ? v.trim() : "";
    if (!text) throw new OpError("invalid_text", t("rt.chat.empty"));
    if (characters(text) > MAX_CHAT_TEXT) throw new OpError("text_too_long", t("rt.chat.tooLong", { max: MAX_CHAT_TEXT }));
    return text;
  }

  /** The held file a send names in `files`, taken out of what is held, and every other held file dropped. At most one a message, as the
   *  API takes; an id this run no longer holds (dropped at a shop switch, sign-out or an earlier send) is refused, with nothing sent. */
  private takeFile(files: unknown): HeldFile | null {
    const held = new Map(this.held);
    this.held.clear();
    if (files === undefined) return null;
    if (!Array.isArray(files) || !files.every((f) => typeof f === "string")) throw new OpError("invalid_request", t("rt.chat.refused"));
    if (files.length === 0) return null;
    if (files.length > 1) throw new OpError("one_file", t("rt.chat.oneFile"));
    const file = held.get(files[0]);
    if (!file) throw new OpError("file_gone", t("rt.chat.fileGone"));
    return file;
  }

  /** Runs `fn` after the message of the same chat before it, whatever that came to. */
  private inTurn<T>(chat: object, fn: () => Promise<T>): Promise<T> {
    const before = this.turns.get(chat) ?? Promise.resolve();
    const mine = before.then(fn);
    this.turns.set(chat, mine.catch(() => undefined));
    return mine;
  }

  /** Refused (`signed_out`) once the person who sent it has signed out, whoever is signed in by now: nothing that waited is sent, shown or
   *  remembered after that. `unsent` is passed ONLY by callers running BEFORE a POST has left (`stillTheirs`). */
  private notForgotten(sent: Sent, unsent?: true): void {
    if (this.forgottenGen !== sent.forgotten) throw new OpError("signed_out", t("rt.signedOut"), unsent);
  }

  /** Looks again, right before a message goes, at what was looked at when it was sent: the same sign-in, a live read, and `shop` still
   *  theirs. */
  private stillTheirs(sent: Sent, shop: string): void {
    this.notForgotten(sent, true);
    this.link.live();
    this.owned(shop);
  }

  /** Where the answer to a message of `target` is shown now, or null for nowhere: another workspace is shown, whose chats and lists have
   *  nothing to do with it. `turn` is false when only the conversation itself is still news: the main chat it was asked in went with a
   *  switch and the one shown since starts empty, so the answer has no question there, while the list may have been read without it. */
  private placeOf(shop: string, target: Target, conv: Conversation, sent: Sent): { at: { bot: string; session?: string }; turn: boolean } | null {
    if (this.link.viewing() !== shop) return null;
    if (target.conv) return { at: { bot: TEAM, session: target.conv.id }, turn: true };
    return this.moves === sent.moves ? { at: { bot: TEAM }, turn: true } : { at: { bot: TEAM, session: conv.id }, turn: false };
  }

  /** Checks the reloaded chat (read-only GET) after an unconfirmed POST before falling back to UNCONFIRMED (item 383j). */
  private async recoverLostExchange(
    shop: ShopRow,
    api: string | null,
    text: string,
    lines: Lines,
    sent: Sent,
    since: number,
    beforeIds: ReadonlySet<string>,
    beforeCount: number,
    beforeThreads: ReadonlySet<string> | null,
  ): Promise<{ thread: ChatThreadView; message: ChatMessageView; answer: ChatMessageView; costSatang?: number } | null> {
    if (lines.file && "mediaType" in lines.file) return null;
    if (api !== null) {
      const read = await this.link.read(shop.id, chatThreadPath(api));
      this.notForgotten(sent);
      if (read.kind === "left") throw this.link.departed(shop.id, read.departure);
      if (read.kind !== "ok") return null;
      const page = decodeChatPage(read.json);
      return page ? findRecoveredExchange(page, text, lines, since, beforeIds, beforeCount) : null;
    }
    if (beforeThreads === null) return null;
    const listed = await this.link.read(shop.id, CHAT_THREADS_PATH);
    this.notForgotten(sent);
    if (listed.kind === "left") throw this.link.departed(shop.id, listed.departure);
    if (listed.kind !== "ok") return null;
    const views = decodeChatThreads(listed.json);
    if (!views) return null;
    const candidates = views
      .filter((v) => !beforeThreads.has(v.id) && !this.gone.has(v.id) && v.createdAt >= since - RECOVER_CLOCK_SKEW_MS)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_RECOVER_CANDIDATES);
    const matches: { thread: ChatThreadView; message: ChatMessageView; answer: ChatMessageView }[] = [];
    for (const cand of candidates) {
      const read = await this.link.read(shop.id, chatThreadPath(cand.id));
      this.notForgotten(sent);
      if (read.kind === "left") throw this.link.departed(shop.id, read.departure);
      if (read.kind !== "ok") continue;
      const page = decodeChatPage(read.json);
      if (!page) continue;
      const found = findRecoveredExchange(page, text, lines, since, beforeIds, 0);
      if (found) matches.push(found);
    }
    return matches.length === 1 ? matches[0] : null;
  }

  /** Posts the words once, with `note` and `sentOnFrom` beside them when there are any: the body is `{ text }` or `{ thread, text }`, and
   *  those two fields only when present, as the API takes them. `since` is when the person's turn began. `read`: the words were read as a
   *  request first (item 383c3c), so the message names that press, by which the API tells Buddy why nothing was started. */
  private async post(shop: ShopRow, target: Target, text: string, lines: Lines, sent: Sent, since: number, read?: ReadFirst): Promise<SendResult> {
    const api = apiOf(target);
    const beforeIds = new Set(target.conv ? target.conv.knownIds : target.main.knownIds);
    const beforeCount = target.conv ? target.conv.count : 0;
    const beforeThreads =
      api === null && this.listedShops.has(shop.id)
        ? new Set([...this.convs.values()].filter((c) => c.shop === shop.id && c.api !== null).map((c) => c.api!))
        : null;
    const characterId = this.characterFor(shop.id, target);
    const answer = await this.link.write(shop.id, CHAT_MESSAGES_PATH, {
      ...(api === null ? {} : { thread: api }),
      text,
      ...(characterId ? { characterId } : {}),
      ...(read?.press ? { press: read.press } : {}),
      ...lines,
    });
    // Direct 401 on the POST itself: provably rejected before server execution (`unsent: true`), even though the 401
    // already triggered `forget()` before `write()` returned. Any other outcome after the POST left (including 200 where
    // the server saved question & answer while the session expired mid-flight) throws non-unsent `signed_out` via
    // `notForgotten(sent)` and is NEVER re-held or resent automatically.
    if (answer.kind === "signed_out") throw this.refusal(answer, shop, "send", true);
    this.notForgotten(sent);
    let exchange = answer.kind === "ok" ? decodeExchange(answer.json) : null;
    if (!exchange) {
      const mayHaveLanded =
        answer.kind === "ok" ||
        (answer.kind === "offline" && !answer.unsent) ||
        (answer.kind === "unavailable" && !answer.code && !answer.unsent);
      if (mayHaveLanded) {
        exchange = await this.recoverLostExchange(shop, api, text, lines, sent, since, beforeIds, beforeCount, beforeThreads);
      }
      if (!exchange) {
        if (answer.kind === "ok") throw new OpError(UNCONFIRMED, t("rt.chat.unreadable"));
        // a conversation removed elsewhere: the next message to the main chat starts a new one
        if (answer.kind === "refused" && answer.code === "thread_not_found" && target.main) target.main.api = null;
        throw this.refusal(answer, shop, "send");
      }
    }
    const { conv, renamed } = await this.goOnIn(shop, target, exchange.thread, sent);
    if (api === null) setChatCharacterId(shop.id, threadKey(TEAM, conv.id), characterId);
    rememberIds(conv.knownIds, [exchange.message.id, exchange.answer.id]);
    if (target.main) rememberIds(target.main.knownIds, [exchange.message.id, exchange.answer.id]);
    const input = { input_id: `${exchange.thread.id}/${exchange.message.id}` };
    const place = this.placeOf(shop.id, target, conv, sent);
    if (!place) return input;
    const { at } = place;
    if (place.turn) {
      // the turn is said only now, and began when the message went: its line says how long Buddy took (`since`)
      this.link.emit({ event: "turn.start", ...at, since });
      const stopReason =
        exchange.answer.stopReason && exchange.answer.stopReason !== "end_turn" ? exchange.answer.stopReason : undefined;
      this.link.emit({
        event: "message",
        ...at,
        id: `${exchange.thread.id}/${exchange.answer.id}`,
        text: answerText(exchange.answer),
        ...(stopReason ? { stopReason } : {}),
      });
      // what the answer cost, as the API priced it (item 247), with what reading the words as a request first did; an answer whose cost
      // cannot be read says none rather than nothing
      const cost = exchange.costSatang === undefined ? undefined : exchange.costSatang + (read?.costSatang ?? 0);
      this.link.emit({ event: "turn.end", ...at, outcome: "done", ...(cost === undefined ? {} : { usage: { cost_satang: cost } }) });
    }
    if (api === null) this.toldOf(conv, at);
    if (renamed) this.link.emit(renamed);
    return input;
  }

  /** A member of the team has the work the words asked for. The API kept the words in the chat with the line that says so, and that line is the
   *  answer: nobody answers in words, so no turn is told. What the chat could not keep is said beside it (`note`), and never as a request
   *  that was not taken: the job has started, whatever is missing here. */
  private async gave(shop: ShopRow, target: Target, end: Given, sent: Sent): Promise<SendResult> {
    this.link.readAgain();
    const cost = end.costSatang === undefined ? {} : { cost_satang: end.costSatang };
    const line = (id: string, ms: number): Msg => ({ id, role: "assistant", text: "", ts: ms / 1000, job: { id: end.taskId, draft: false }, given: end.job });
    const unkept = `${UNKEPT_LINE}${end.taskId}`;
    const exchange = decodeExchange(end.json);
    if (!exchange || this.gone.has(exchange.thread.id)) {
      // a conversation removed elsewhere: the next message to the main chat starts a new one
      if (end.notKept === "thread_not_found" && target.main) target.main.api = null;
      return { input_id: unkept, given: { line: line(unkept, this.link.now()), note: t("rt.chat.askNotKept"), ...cost } };
    }
    const { thread, message, answer } = exchange;
    const input = { input_id: `${thread.id}/${message.id}` };
    const api = apiOf(target);
    // The same words sent again from another chat are the same press, which is kept where it was first sent (chatAsk.ts). A conversation that
    // holds nothing but this request is the chat it was sent from now; one with more in it is not what this chat shows, and stays its own.
    if (api === null ? thread.messageCount > 2 : api !== thread.id) {
      const news = !this.byApi.has(thread.id);
      const other = this.remember(shop.id, thread);
      if (news) {
        other.titleGenerated = true;
        if (this.link.viewing() === shop.id) this.toldOf(other, { bot: TEAM, session: other.id });
      }
      return { ...input, given: { line: line(unkept, answer.at), note: t("rt.chat.askNotKept"), ...cost } };
    }
    const { conv, renamed } = await this.goOnIn(shop, target, thread, sent);
    if (api === null) setChatCharacterId(shop.id, threadKey(TEAM, conv.id), null);
    rememberIds(conv.knownIds, [message.id, answer.id]);
    if (target.main) rememberIds(target.main.knownIds, [message.id, answer.id]);
    // nobody has answered in it yet, so there is nothing for a model to name it by but the person's own words, which do
    if (api === null) conv.titleGenerated = true;
    const place = this.placeOf(shop.id, target, conv, sent);
    if (place) {
      if (api === null) this.toldOf(conv, place.at);
      if (renamed) this.link.emit(renamed);
    }
    return { ...input, given: { line: line(`${thread.id}/${answer.id}`, answer.at), ...cost } };
  }

  /** Why nobody started on what the words asked for, in the person's words. Nothing was done, and the words are not sent on: Buddy would
   *  answer them as if nobody had been asked. */
  private notStarted(shop: ShopRow, code: string, job: JobGiven | null): OpError {
    if (code === "shop_mismatch") return new OpError(code, t("chat.notSentMoved"));
    if (code === "team_paused") return new OpError(code, t("rt.chat.askTeamPaused"));
    if (code === "consent_required") return new OpError(code, t("rt.chat.consent"));
    const who = this.link.called(shop.id, job?.member ?? TEAM);
    if (code === "member_paused") return new OpError(code, t("rt.chat.askMemberPaused", { who }));
    if (code === "member_off") return new OpError(code, t("rt.chat.askMemberOff", { who }));
    return new OpError(code, t("rt.chat.askNotStarted", { who }));
  }

  /** The conversation the API keeps what was sent in is the one `target` goes on in from now on. When the person named the chat before its
   *  first message, `renamed` is what there is to say of that name once the API has it, or has not. */
  private async goOnIn(shop: ShopRow, target: Target, thread: ChatThreadView, sent: Sent): Promise<{ conv: Conversation; renamed: ThreadEvent | null }> {
    const customTitleBefore = target.conv?.api === null && target.conv.titleCustom ? target.conv.title : null;
    const conv = this.remember(shop.id, thread, target.conv?.id);
    let renameSyncError: string | null = null;
    let emitRenamed = false;
    if (customTitleBefore) {
      // The person renamed a prepared chat before sending its first message: await syncing it to the API thread so
      // `titleCustom` is persisted before any list read or auto-title runs, and revert honestly if the write fails.
      const synced = await this.link.write(shop.id, CHAT_RENAME_PATH, { id: thread.id, title: customTitleBefore, expectedShop: shop.id });
      this.notForgotten(sent);
      if (this.convs.get(conv.id) === conv) {
        const updated = synced.kind === "ok" && isObj(synced.json) ? decodeChatThread(synced.json.thread) : null;
        if (updated) {
          conv.title = updated.title;
          conv.titleCustom = true;
          conv.titleVer = ++this.titleGen;
          if (conv.title !== customTitleBefore) emitRenamed = true;
        } else {
          conv.title = thread.title;
          conv.titleCustom = thread.titleCustom === true;
          conv.titleGenerated = true;
          conv.titleVer = ++this.titleGen;
          renameSyncError = synced.kind === "ok" ? t("rt.chat.unreadable") : this.refusal(synced, shop, "rename").message;
          emitRenamed = true;
        }
      }
    }
    if (target.main) target.main.api = thread.id;
    return { conv, renamed: emitRenamed ? { event: "thread.renamed", bot: TEAM, thread: conv.id, title: conv.title, ...(renameSyncError ? { error: renameSyncError } : {}) } : null };
  }

  /** The main chat's first message made a conversation: it is listed with the others from now on. A prepared conversation's first
   *  message gives it its id on the API, so it is announced too: the list re-reads and the row gets its link (Copy link). Its announcement
   *  carries the conversation's `session`, because an unscoped one is read as the main chat's own and would make this conversation the main one. */
  private toldOf(conv: Conversation, at: { bot: string; session?: string }): void {
    const link = conv.api !== null && conv.id !== conv.api ? { workspace: conv.shop, chat: conv.api } : undefined;
    this.link.emit({ event: "thread.added", ...at, thread: conv.id, title: conv.title, ...(link ? { link } : {}) });
  }

  /** The removal itself, once the conversation's own messages are done: the shop is checked again (the person may have stopped owning it
   *  while the removal waited), then the conversation is deleted on the API, or just dropped when no message ever made it there. */
  private async erase(conv: Conversation, approval?: string): Promise<{ thread: string; archived: boolean }> {
    const shop = this.owned(conv.shop, "rt.chat.removeOwnerOnly");
    if (conv.api !== null) {
      if (!approval || this.removals.get(approval)?.conv !== conv) throw new OpError("approval_required", t("rt.chat.removeApproval"));
      const answer = await this.link.write(shop.id, CHAT_REMOVE_PATH, { id: conv.api, approval });
      if (answer.kind !== "ok") {
        // A refusal keeps the row. A later explicit read reconciles a conversation removed elsewhere.
        throw this.refusal(answer, shop, "remove");
      }
      if (!removed(answer.json, conv.api)) throw new OpError("unavailable", t("rt.chat.unreadable"));
    }
    this.dismiss(conv);
    return { thread: conv.id, archived: false };
  }

  /** A conversation that is gone: no longer known here, never listed again by a read that began before it went, and the screens are
   *  told (`thread.removed`), so its row and its chat go from the store. */
  private dismiss(conv: Conversation): void {
    for (const [id, held] of this.removals) if (held.conv === conv) this.removals.delete(id);
    if (conv.api !== null) this.gone.add(conv.api);
    this.drop(conv);
    this.link.emit({ event: "thread.removed", bot: TEAM, thread: conv.id });
  }

  /** Keeps what the API said of a conversation of `shop`, under the id the screens already call it (`id`), else the one they called
   *  it by before, else its own. A conversation already known is updated in place: a message waiting behind the one that made it
   *  holds that same record (`inTurn`), and must see the API's id. Its name is the API's, the owner's first words (a started conversation's
   *  brief), since Manut AI's lines are fields of their own and never part of them (item 102l-5). A list that was read before the answer
   *  that names a prepared chat's conversation has it as one of its own by then: it is one conversation, and goes on under the chat's id. */
  private remember(shop: string, view: ChatThreadView, id = this.byApi.get(view.id) ?? view.id): Conversation {
    const listed = this.byApi.get(view.id);
    if (listed !== undefined && listed !== id) this.convs.delete(listed);
    const said = {
      shop,
      api: view.id,
      title: view.title,
      ...(view.titleCustom ? { titleCustom: true } : {}),
      createdAt: view.createdAt,
      updatedAt: view.updatedAt,
      count: view.messageCount,
    };
    const was = this.convs.get(id);
    const conv: Conversation = was ? Object.assign(was, said) : { id, key: null, titleVer: 0, knownIds: new Set(), ...said };
    this.convs.set(id, conv);
    this.byApi.set(view.id, id);
    if (id !== view.id) recordDurableThread(shop, TEAM, id, view.id);
    return conv;
  }

  private drop(conv: Conversation): void {
    this.convs.delete(conv.id);
    if (conv.api !== null) this.byApi.delete(conv.api);
    if (this.main && conv.api !== null && this.main.api === conv.api) this.main.api = null;
  }

  /** The API's refusal of a message (`send`), of a read (`read`), of a rename (`rename`) or of a removal (`remove`), in the person's words. */
  private refusal(answer: Refused, shop: ShopRow, what: "send" | "read" | "remove" | "rename", unsent?: true): OpError {
    if (answer.kind === "left") return this.link.departed(shop.id, answer.departure);
    if (answer.kind === "signed_out") return new OpError("signed_out", t("rt.signedOut"), unsent);
    if (answer.kind === "offline") {
      // A message that never left this computer did not go. One that left and got no answer may have been taken (item 383c3b).
      return what === "send" && !answer.unsent ? new OpError(UNCONFIRMED, t("rt.chat.noReply")) : new OpError("offline", t("rt.offline"));
    }
    if (answer.kind === "unavailable") {
      // The API's own 5xx answers (`not_configured`, `meter_unavailable`, `provider_error`, `chat_unavailable`) come before anything is
      // kept. Any other, and a request that got no answer, may have come after: it is said as no answer, and nothing is sent again.
      if (what === "read") return new OpError("unavailable", t("rt.unavailable"));
      if (what === "rename") return new OpError("unavailable", t("rt.chat.renameUnavailable"));
      // a removal that got no answer may have gone through, so it says that, and a second press is safe: a conversation already gone is
      // `thread_not_found`, which leaves the list
      if (what === "remove") return new OpError("unavailable", t("rt.chat.removeUnavailable"));
      if (answer.code === "not_configured" && what === "send") return new OpError("not_configured", t("rt.chat.notConfigured"));
      if (answer.code) return new OpError(answer.code, t("rt.chat.unavailable"));
      return answer.unsent ? new OpError("unavailable", t("rt.unavailable")) : new OpError(UNCONFIRMED, t("rt.chat.noReply"));
    }
    const json = isObj(answer.json) ? answer.json : {};
    if (what === "rename") {
      if (answer.code === "thread_not_found") return new OpError(answer.code, t("rt.chat.threadGone"));
      if (answer.code === "owner_only") return new OpError(answer.code, t("rt.chat.renameOwnerOnly", { owner: shop.owner, shop: shop.name }));
      if (answer.code === "shop_mismatch") return new OpError(answer.code, t("team.shopMoved"));
      if (answer.code === "title_too_long") return new OpError(answer.code, t("row.renameTooLong", { max: num(json.maxChars) ?? MAX_CHAT_TITLE }));
      if (answer.code === "invalid_title") return new OpError(answer.code, t("row.renameInvalid"));
      return new OpError(answer.code || "refused", t("rt.chat.renameRefused"));
    }
    if (what === "remove") {
      // the removal route stays open with the chat switched off, so the chat's other refusals are not its own
      if (answer.code === "thread_not_found") return new OpError(answer.code, t("rt.chat.threadGone"));
      if (answer.code.startsWith("approval_") || ["already_decided", "changed", "superseded", "not_offered", "thread_changed"].includes(answer.code)) return new OpError(answer.code, t("rt.chat.removeApproval"));
      if (answer.code === "owner_only") return new OpError(answer.code, t("rt.chat.removeOwnerOnly", { owner: shop.owner, shop: shop.name }));
      return new OpError(answer.code || "refused", t("rt.chat.removeRefused"));
    }
    const said = (words: string) => new OpError(answer.code, words);
    switch (answer.code) {
      // an API from before the chat answers its routes 404 `not_found`, as one with the chat switched off would refuse it
      case "feature_disabled":
      case "not_found":
        return said(t("rt.chat.disabled"));
      case "budget_exceeded":
        // A workspace that waits to be counted in reached its free allowance (item 305c), not a month's paid limit.
        return said(t(json.freeCap === true ? "rt.chat.budgetFree" : "rt.chat.budget"));
      case "not_counted_in":
        return said(t("rt.chat.notCountedIn"));
      case "owner_only":
        return said(t("rt.chat.ownerOnly", { owner: shop.owner, shop: shop.name }));
      case "consent_required":
        return said(t("rt.chat.consent"));
      case "rate_limited": {
        const now = this.link.now();
        const wait = num(json.retryAfter) ?? 60;
        return said(t("rt.chat.rateLimited", { perHour: num(json.perHour) ?? PER_HOUR, time: dayTime(now + wait * 1000, now) }));
      }
      case "thread_full":
        return said(t("rt.chat.threadFull", { max: num(json.maxMessages) ?? MAX_THREAD_MESSAGES }));
      case "threads_full":
        return said(t("rt.chat.threadsFull", { max: num(json.maxThreads) ?? MAX_THREADS }));
      case "chats_full":
        return said(t("rt.chat.chatsFull", { max: num(json.maxMessages) ?? MAX_CHATS_MESSAGES }));
      case "text_too_long":
        return said(t("rt.chat.tooLong", { max: num(json.maxChars) ?? MAX_CHAT_TEXT }));
      case "file_too_long":
        return said(t("rt.chat.fileTooLong", { max: num(json.maxChars) ?? MAX_FILE_CHARS }));
      case "files_full":
        return said(t("rt.chat.filesFull", { max: num(json.maxFiles) ?? MAX_THREAD_FILES }));
      case "chat_files_full":
        return said(t("rt.chat.chatFilesFull", { max: num(json.maxFiles) ?? MAX_TASK_FILES }));
      case "invalid_file":
        return said(t("rt.chat.fileRefused"));
      case "unsupported_file":
        return said(t("rt.chat.mediaUnsupported"));
      case "file_too_big":
        return said(t("rt.chat.mediaTooBig", { max: (num(json.maxBytes) ?? MAX_MEDIA_BYTES) / 1024 / 1024 }));
      case "image_too_large":
        return said(t("rt.chat.imageTooLarge", { max: num(json.maxEdgePx) ?? 8000 }));
      case "pdf_too_long":
        return said(t("rt.chat.pdfTooLong", { max: num(json.maxPages) ?? 10 }));
      case "unreadable_pdf":
        return said(t("rt.chat.pdfUnreadable"));
      case "thread_not_found":
        return said(t("rt.chat.threadGone"));
      case "invalid_text":
        return said(t("rt.chat.empty"));
    }
    return new OpError(answer.code || "refused", what === "send" ? t("rt.chat.refused") : t("rt.unavailable"));
  }
}

/** A conversation as one of Buddy's threads: marked a conversation (`kind: "chat"`), so the screens never take it for the team's work.
 *  Its title is the owner's first words, so the row's second line says them as the owner's until its messages are read. */
function rowOf(conv: Conversation): ThreadRow {
  return {
    thread: conv.id,
    title: conv.title,
    cwd: "",
    started_at: conv.createdAt / 1000,
    last: conv.updatedAt / 1000,
    running: false,
    needs: false,
    message_count: conv.count,
    preview: conv.count > 0 ? conv.title : "",
    kind: "chat",
    // A conversation the API has made can be linked to (item 331b): its workspace and its id there. One still being prepared
    // here has no id on the API yet, so no link.
    ...(conv.api !== null ? { link: { workspace: conv.shop, chat: conv.api } } : {}),
  };
}

/** A conversation's messages as the screens draw them (items 102l-3 and 102l-5): an owner's message that was sent on from another
 *  conversation with its mark in front, from its `sentOnFrom`, as on this Mac, and any other as the words it kept; Buddy's answer to a
 *  message that carried the note (`noted`) without its reach block, which its card stood for while the app ran (an answer that was only
 *  the block leaves no message, as it left no bubble then). Any other answer keeps every word Buddy wrote. A message with no words that
 *  names a job (item 383c3a) is the line where the request before it was given to a member of the team: a row with no text, its `job`
 *  and its `given`. Words that Buddy did write are always the answer, so a job beside them is left out and the words are not. */
function shownMessages(api: string, messages: ChatMessageView[], entries?: readonly HistoryEntryV1[]): ThreadOpenResult["messages"] {
  const overlay = new Map<string, HistoryOverlay>();
  let noted = false;
  for (const m of messages) {
    const id = `${api}/${m.id}`;
    if (m.from === "owner") {
      noted = m.noted === true;
      overlay.set(id, {
        text: m.sentOnFrom === undefined ? m.text : fromChatText(m.sentOnFrom, m.text),
        ...(m.file ? { files: [m.file] } : {}),
      });
      continue;
    }
    const text = noted ? hideReachBlocks(answerText(m)) : answerText(m);
    noted = false;
    if (text.trim()) {
      overlay.set(id, { text });
    } else if (m.job) {
      overlay.set(id, { hidden: true, job: { id: m.job.taskId, draft: false }, given: { kind: m.job.kind, member: m.job.member } });
    } else {
      overlay.set(id, { hidden: true });
    }
  }
  const source: readonly HistoryEntryV1[] =
    entries ??
    messages.map((m, idx): HistoryEntryV1 => {
      const id = `${api}/${m.id}`;
      const match = /^m([1-9][0-9]*)$/.exec(m.id);
      const seq = match ? Number(match[1]) : idx + 1;
      const isOwner = m.from === "owner";
      const isJobOnly = !isOwner && !m.text.trim() && m.job !== undefined;
      return {
        v: HISTORY_VERSION,
        id,
        chat: api,
        seq,
        at: m.at,
        place: "cloud",
        by: isOwner ? { kind: "owner" } : { kind: "member", id: "buddy" },
        what: isJobOnly
          ? { type: "job", unknown: true, raw: { type: "job", kind: m.job!.kind, member: m.job!.member, taskId: m.job!.taskId } }
          : { type: "message", text: m.text },
      };
    });
  // Server threads return committed exchanges; pass `running: true` so legacy server views keep exact message shape
  // while sharing the one `HistoryEntryV1` reader (dropping unknown `what.type` entries unless overlaid with `given`).
  return historyEntriesToMsgs(source, { running: true, overlay });
}

/** A conversation as `thread.open` gives it. `older` is the API's cursor for the messages before these, which Show older reads
 *  (`thread.older`); it is left out when these are the first messages, or none have been read. */
function openOf(conv: Conversation, messages: ChatMessageView[], older: string | null = null, entries?: readonly HistoryEntryV1[]): ThreadOpenResult {
  const api = conv.api ?? conv.id;
  return {
    thread: conv.id,
    session_id: conv.id,
    title: conv.title,
    cwd: "",
    messages: shownMessages(api, messages, entries),
    running: false,
    model: "",
    provider: "",
    reasoning: "",
    ...(older === null ? {} : { older }),
  };
}
