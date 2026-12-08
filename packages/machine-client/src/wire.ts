/// What the Mac sends a paired phone inside the channel, as the desktop's side writes it (apps/desktop/src/remote/
/// project.ts and serve.ts, item 78b). The shapes are mirrored here, not imported: the desktop's files belong to another
/// app, and the phone reads only what it is sent. Every reader below takes the Mac's JSON as `unknown` and keeps only
/// fields of the expected shape, so a message from a newer Mac with more in it still reads, and one with less is dropped
/// rather than drawn half.
///
/// Nothing here is ever written anywhere: a chat lives in the page's memory only (docs/web-app.md, "Your Mac").

export type ChatState = "working" | "needs_you" | "done";

export interface ChatRow {
  readonly chat: string;
  readonly title: string;
  readonly state: ChatState;
  readonly updatedAt: number;
}

export interface MessageView {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly ts: number;
  readonly pictures?: readonly { index: number; name: string }[];
  /// A text file that went with the person's message (item 343b), by name: its words stay on the machine.
  readonly files?: readonly { name: string }[];
  /// The person's message only: the agent's session took it, at this time (ms), because its turn started with it or the agent
  /// said it took it from its queue (item 343b). The one read acknowledgement a machine gives; never set on a timer.
  readonly seenAt?: number;
  /// The person's message only: the agent has it waiting behind its running turn and has not taken it yet (item 343b).
  readonly queued?: true;
}

/// What a phone may answer an approval with (project.ts `PhoneOption`).
export type PhoneOption = "once" | "deny";

/// Which plain sentence the Mac's card says for an approval (item 309c, project.ts `PlainView`), for the phone to say in its
/// own words in place of the raw title. Each kind of sentence carries exactly what it needs: the one file it names, a
/// count, or the tool's name; and `files` are names the phone shows under it as the Mac sent them. Every text in it is a
/// part of the ask's title.
export type PlainSays =
  | { readonly says: "run" | "changeAny" | "deleteAny" | "readAny" | "fetch" }
  | { readonly says: "change" | "delete" | "read"; readonly file: string }
  | { readonly says: "changeN" | "deleteN" | "readN"; readonly n: number }
  | { readonly says: "tool"; readonly tool: string };
export type PlainAskWords = PlainSays & { readonly files: readonly string[] };

/// The most names a plain sentence may show under it. The Mac sends at most one today (a name its title carried that the
/// sentence cannot hold); a sentence with more is read as no sentence, so the phone draws the title.
export const PLAIN_FILES_MAX = 8;

export interface ApprovalAsk {
  readonly kind: "approval";
  readonly id: string;
  readonly revision: number;
  readonly open: boolean;
  readonly ts: number;
  readonly title: string;
  /// The card's plain sentence. Absent when the card keeps the title, from a Mac older than item 309c, or when what the Mac
  /// sent was not of a known shape (`readPlain`): the phone then draws `title` as it always has.
  readonly plain?: PlainAskWords;
  readonly command: string;
  /// The command is longer than the Mac sends a phone: `command` is its start, and it is allowed only on the Mac.
  readonly long?: true;
  /// The Mac's card shows the command as it is, since it may hold a key: it is not sent (`command` is empty), and it is
  /// allowed only on the Mac (project.ts `keyed`, item 121).
  readonly keyed?: true;
  /// The command holds characters that do not show, each a visible mark in `command` (`⟨U+202E⟩`, item 121).
  readonly hidden?: true;
  readonly cwd?: string;
  readonly plan?: string;
  readonly from?: string;
  readonly offers: readonly PhoneOption[];
  readonly needsUpdate?: true;
  readonly outcome?: "allowed" | "declined" | "expired";
}

export interface AskQuestion {
  readonly id: string;
  readonly question: string;
  readonly choices?: readonly string[];
  readonly multi?: true;
}

export interface QuestionAsk {
  readonly kind: "question";
  readonly id: string;
  readonly revision: number;
  readonly open: boolean;
  readonly ts: number;
  readonly question: string;
  readonly choices?: readonly string[];
  readonly multi?: true;
  readonly questions?: readonly AskQuestion[];
  readonly from?: string;
  readonly outcome?: "answered" | "expired";
}

export type AskView = ApprovalAsk | QuestionAsk;

export interface ChatView {
  readonly chat: string;
  readonly title: string;
  readonly state: ChatState;
  readonly step: string | null;
  readonly messages: readonly MessageView[];
  readonly asks: readonly AskView[];
}

/// Where the phone stands in a chat's journal (journal.ts).
export interface Cursor {
  readonly journal: string;
  readonly seq: number;
}

export type ChatEvent =
  | { readonly k: "state"; readonly state: ChatState; readonly step: string | null; readonly title: string }
  | { readonly k: "message"; readonly message: MessageView }
  | { readonly k: "ask"; readonly ask: AskView };

/// A chat's changes since a cursor (project.ts `ChatChanges`, docs/multi-machine.md part 13): the Mac's answer to `catchup`
/// with `compact: true`, which a client sends only to a machine whose `status` says `compact: true`. Its title, state and
/// step now, the ids of its messages and asks in their order now, and each message and ask an event since the cursor
/// touched, as it is now.
export interface ChatChanges {
  readonly chat: string;
  readonly title: string;
  readonly state: ChatState;
  readonly step: string | null;
  readonly order: { readonly messages: readonly string[]; readonly asks: readonly string[] };
  readonly messages: readonly MessageView[];
  readonly asks: readonly AskView[];
}

/// The newest messages a view keeps, as the Mac's snapshot does (project.ts `MAX_MESSAGES`).
export const MAX_MESSAGES = 100;

/// The text the Mac binds an Allow's challenge to (project.ts `askBinding`): the chat and the ask, as a JSON pair. The
/// phone computes it from what its own screen shows, never from the challenge it was sent.
export function askBinding(chat: string, ask: string): string {
  return JSON.stringify([chat, ask]);
}

type Raw = Record<string, unknown>;

const obj = (value: unknown): Raw | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : null);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const strs = (value: unknown): string[] | null => (Array.isArray(value) && value.every((v) => typeof v === "string") ? (value as string[]) : null);
const STATES: readonly string[] = ["working", "needs_you", "done"];
const state = (value: unknown): ChatState | null => (typeof value === "string" && STATES.includes(value) ? (value as ChatState) : null);

export function readRow(value: unknown): ChatRow | null {
  const o = obj(value);
  const chat = str(o?.chat);
  const title = str(o?.title);
  const st = state(o?.state);
  const updatedAt = num(o?.updatedAt);
  return o && chat !== null && title !== null && st && updatedAt !== null ? { chat, title, state: st, updatedAt } : null;
}

export function readMessage(value: unknown): MessageView | null {
  const o = obj(value);
  const id = str(o?.id);
  const text = str(o?.text);
  const ts = num(o?.ts);
  const role = o?.role === "user" || o?.role === "assistant" ? o.role : null;
  if (!o || id === null || text === null || ts === null || !role) return null;
  const pictures = Array.isArray(o.pictures) ? o.pictures.flatMap((p) => {
    const ref = obj(p);
    return ref && typeof ref.index === "number" && Number.isSafeInteger(ref.index) && ref.index >= 0 && typeof ref.name === "string" ? [{ index: ref.index, name: ref.name }] : [];
  }) : [];
  const files = Array.isArray(o.files) ? o.files.flatMap((f) => {
    const ref = obj(f);
    return ref && typeof ref.name === "string" ? [{ name: ref.name }] : [];
  }) : [];
  // Seen and Queued are the person's own messages' alone, and one message is never both: a machine that said both is read as
  // saying neither, so a receipt is never shown from a message whose state is unclear.
  const seenAt = role === "user" && typeof o.seenAt === "number" && Number.isSafeInteger(o.seenAt) && o.seenAt > 0 ? o.seenAt : null;
  const queued = role === "user" && o.queued === true;
  return { id, role, text, ts, ...(pictures.length ? { pictures } : {}), ...(files.length ? { files } : {}), ...(seenAt !== null && !queued ? { seenAt } : {}), ...(queued && seenAt === null ? { queued: true as const } : {}) };
}

function optional<K extends string, V>(key: K, value: V | null | undefined): { [P in K]?: V } {
  return (value === null || value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

const PLAIN_BARE: readonly string[] = ["run", "changeAny", "deleteAny", "readAny", "fetch"];
const PLAIN_FILE: readonly string[] = ["change", "delete", "read"];
const PLAIN_COUNT: readonly string[] = ["changeN", "deleteN", "readN"];

/// An approval's plain sentence, or null for none. Null for anything not of a known shape: no object, a `says` this build
/// does not know (a newer Mac's sentence), a missing or empty name or count where the sentence needs one, `files` that are
/// not a list of non-empty texts or are more than `PLAIN_FILES_MAX`, or any name that is not a part of the ask's title.
/// That last keeps the promise that a sentence never shows the phone more than the title did, whatever a Mac sends.
export function readPlain(value: unknown, title: string): PlainAskWords | null {
  const o = obj(value);
  if (!o || typeof o.says !== "string") return null;
  const files = o.files === undefined ? [] : strs(o.files);
  if (!files || files.length > PLAIN_FILES_MAX) return null;
  const inTitle = (x: unknown): x is string => typeof x === "string" && x !== "" && title.includes(x);
  if (!files.every(inTitle)) return null;
  const says = o.says;
  if (PLAIN_BARE.includes(says)) return { says: says as "run", files };
  if (PLAIN_FILE.includes(says)) return inTitle(o.file) ? { says: says as "change", file: o.file, files } : null;
  if (PLAIN_COUNT.includes(says)) return typeof o.n === "number" && Number.isSafeInteger(o.n) && o.n > 1 ? { says: says as "changeN", n: o.n, files } : null;
  if (says === "tool") return inTitle(o.tool) ? { says, tool: o.tool, files } : null;
  return null;
}

export function readAsk(value: unknown): AskView | null {
  const o = obj(value);
  const id = str(o?.id);
  const revision = num(o?.revision);
  const ts = num(o?.ts);
  if (!o || id === null || revision === null || !Number.isSafeInteger(revision) || revision < 1 || ts === null || typeof o.open !== "boolean") return null;
  const from = str(o.from);
  if (o.kind === "approval") {
    const title = str(o.title);
    const command = str(o.command);
    // A command the Mac could not send whole, or kept because it may hold a key, is never allowed from here, whatever the
    // offers say.
    const long = o.long === true;
    const keyed = o.keyed === true;
    const offers = strs(o.offers)?.filter((x): x is PhoneOption => x === "deny" || (x === "once" && !long && !keyed));
    if (title === null || command === null || !offers) return null;
    const outcome: ApprovalAsk["outcome"] | null = o.outcome === "allowed" || o.outcome === "declined" || o.outcome === "expired" ? o.outcome : null;
    return {
      kind: "approval",
      id,
      revision,
      open: o.open,
      ts,
      title,
      ...optional("plain", readPlain(o.plain, title)),
      command,
      ...(long ? { long: true as const } : {}),
      ...(keyed ? { keyed: true as const } : {}),
      ...(o.hidden === true ? { hidden: true as const } : {}),
      ...optional("cwd", str(o.cwd)),
      ...optional("plan", str(o.plan)),
      ...optional("from", from),
      offers,
      ...(o.needsUpdate === true ? { needsUpdate: true as const } : {}),
      ...optional("outcome", outcome),
    };
  }
  if (o.kind === "question") {
    const question = str(o.question);
    if (question === null) return null;
    const questions = Array.isArray(o.questions)
      ? o.questions.map((q): AskQuestion | null => {
          const qo = obj(q);
          const qid = str(qo?.id);
          const qtext = str(qo?.question);
          if (!qo || qid === null || qtext === null) return null;
          return { id: qid, question: qtext, ...optional("choices", strs(qo.choices)), ...(qo.multi === true ? { multi: true as const } : {}) };
        })
      : null;
    if (questions?.some((q) => q === null)) return null;
    const outcome: QuestionAsk["outcome"] | null = o.outcome === "answered" || o.outcome === "expired" ? o.outcome : null;
    return {
      kind: "question",
      id,
      revision,
      open: o.open,
      ts,
      question,
      ...optional("choices", strs(o.choices)),
      ...(o.multi === true ? { multi: true as const } : {}),
      ...(questions && questions.length > 0 ? { questions: questions as AskQuestion[] } : {}),
      ...optional("from", from),
      ...optional("outcome", outcome),
    };
  }
  return null;
}

export function readView(value: unknown): ChatView | null {
  const o = obj(value);
  const chat = str(o?.chat);
  const title = str(o?.title);
  const st = state(o?.state);
  if (!o || chat === null || title === null || !st || !Array.isArray(o.messages) || !Array.isArray(o.asks)) return null;
  const step = o.step === null ? null : str(o.step);
  if (step === null && o.step !== null) return null;
  const messages = o.messages.map(readMessage);
  const asks = o.asks.map(readAsk);
  if (messages.some((m) => m === null) || asks.some((a) => a === null)) return null;
  return { chat, title, state: st, step, messages: messages as MessageView[], asks: asks as AskView[] };
}

export function readCursor(value: unknown): Cursor | null {
  const o = obj(value);
  const journal = str(o?.journal);
  const seq = num(o?.seq);
  return o && journal !== null && journal.length <= 64 && seq !== null && Number.isSafeInteger(seq) && seq >= 0 ? { journal, seq } : null;
}

export function readEvent(value: unknown): ChatEvent | null {
  const o = obj(value);
  if (o?.k === "state") {
    const st = state(o.state);
    const title = str(o.title);
    const step = o.step === null ? null : str(o.step);
    return st && title !== null && (step !== null || o.step === null) ? { k: "state", state: st, step, title } : null;
  }
  if (o?.k === "message") {
    const message = readMessage(o.message);
    return message ? { k: "message", message } : null;
  }
  if (o?.k === "ask") {
    const ask = readAsk(o.ask);
    return ask ? { k: "ask", ask } : null;
  }
  return null;
}

/// A `changes` answer, read as `readView` reads a view: dropped whole when any part of it is not of its shape.
export function readChanges(value: unknown): ChatChanges | null {
  const o = obj(value);
  const chat = str(o?.chat);
  const title = str(o?.title);
  const st = state(o?.state);
  const order = obj(o?.order);
  const messageIds = strs(order?.messages);
  const askIds = strs(order?.asks);
  if (!o || chat === null || title === null || !st || !messageIds || !askIds || !Array.isArray(o.messages) || !Array.isArray(o.asks)) return null;
  const step = o.step === null ? null : str(o.step);
  if (step === null && o.step !== null) return null;
  const messages = o.messages.map(readMessage);
  const asks = o.asks.map(readAsk);
  if (messages.some((m) => m === null) || asks.some((a) => a === null)) return null;
  return { chat, title, state: st, step, order: { messages: [...messageIds], asks: [...askIds] }, messages: messages as MessageView[], asks: asks as AskView[] };
}

/// Each id of `order` in turn, taken from `touched` when an event since the cursor touched it and from `kept` when not;
/// null when an id is in neither.
function inOrder<T extends { readonly id: string }>(order: readonly string[], touched: readonly T[], kept: readonly T[]): T[] | null {
  const fresh = new Map(touched.map((x) => [x.id, x]));
  const held = new Map(kept.map((x) => [x.id, x]));
  const out: T[] = [];
  for (const id of order) {
    const item = fresh.get(id) ?? held.get(id);
    if (!item) return null;
    out.push(item);
  }
  return out;
}

/// The chat a kept copy and the Mac's changes since its cursor make: every message and ask in the Mac's order now, so the
/// result is the Mac's own view rather than a replay's guess at it. Null when the changes name another chat, or when an id
/// is in neither the changes nor the kept copy: the copy was not what its cursor said, and the client asks for the whole
/// chat again (`open`).
export function applyChanges(kept: ChatView, changes: ChatChanges): ChatView | null {
  if (kept.chat !== changes.chat) return null;
  const messages = inOrder(changes.order.messages, changes.messages, kept.messages);
  const asks = inOrder(changes.order.asks, changes.asks, kept.asks);
  return messages && asks ? { chat: kept.chat, title: changes.title, state: changes.state, step: changes.step, messages, asks } : null;
}

/// A view with one event applied: what the Mac's own `chatEvents` took it from and to (project.ts).
export function applyEvent(view: ChatView, event: ChatEvent): ChatView {
  switch (event.k) {
    case "state":
      return { ...view, state: event.state, step: event.step, title: event.title };
    case "message": {
      const at = view.messages.findIndex((m) => m.id === event.message.id);
      const messages = at === -1 ? [...view.messages, event.message] : view.messages.map((m, i) => (i === at ? event.message : m));
      return { ...view, messages: messages.slice(-MAX_MESSAGES) };
    }
    case "ask": {
      const at = view.asks.findIndex((a) => a.id === event.ask.id);
      const asks = at === -1 ? [...view.asks, event.ask] : view.asks.map((a, i) => (i === at ? event.ask : a));
      return { ...view, asks };
    }
  }
}
