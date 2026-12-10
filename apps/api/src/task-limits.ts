// The named limits, id patterns and storage-key prefixes of the task's Durable Object: how much one task keeps, how
// long a lease or a hold lasts, the most one request may carry. They are apart from `task-object.ts` so each limit
// reads in one place (rfc7a: moved out of it unchanged; `task-object.ts` still exports the ones it exported before).

export const MAX_BODY_BYTES = 256 * 1024;
export const MAX_WRITES_PER_MINUTE = 120;
export const MAX_IDEMPOTENCY_KEYS = 200;
/// Retained events per task. Past this, the oldest entries are dropped and the
/// floor advances; replay below the floor answers resync-required instead of a
/// partial history.
export const MAX_EVENTS = 100;
/// Pilot execution bounds, applied per attempt unless the claim narrows them:
/// at most this many tool operations, this long of active runtime. Waiting
/// for a human approval holds the attempt without consuming either.
export const DEFAULT_MAX_STEPS = 40;
export const DEFAULT_MAX_ACTIVE_SECONDS = 1200;
export const LEASE_SECONDS = 300;
export const MAX_REPLAY_LIMIT = 1000;
/// Most attempts a single export carries. Claims can grow without bound, so
/// an unbounded read would let one hot task swell the whole export.
export const MAX_EXPORT_ATTEMPTS = 200;
/// The most requests one read of named requests may name (`GET /requests?id=`). The approvals list asks a task for at
/// most this many at a time (approvals.ts), so the read stays bounded by what it asks for, however much the task holds.
export const MAX_NAMED_REQUESTS = 100;
/// The longest request id that read takes: every request shares its action's id, a UUID.
export const MAX_REQUEST_ID = 128;
/// The ids of the requests the retention prune removed that the shop's approval lookup has not yet heard of
/// (`pruneExpired`), kept until a report lands.
export const LOOKUP_GONE = "lookup-gone";
/// The most ids that note keeps, newest last. It grows only while reports fail, prune after prune; 2,000 UUIDs stay far
/// inside what one stored value may hold. An id it drops is the old case: its entry stays until a read reaches it.
export const MAX_LOOKUP_GONE = 2_000;
/// The most presses of the owner's next step one task remembers (`POST /next`), oldest forgotten first. A press is
/// delivered again within moments of its first delivery, and a job is pressed a handful of times, so this is far past any
/// real use; it keeps one task's storage bounded however often a client presses.
export const MAX_NEXT_PRESSES = 100;
/// A press's id: what the desktop makes (`crypto.randomUUID()`), or any id of the same alphabet and size.
export const PRESS_ID = /^[A-Za-z0-9_-]{8,64}$/;
/// How long a Try this step again holds the attempt it was pressed on before its run claims a new one. The route claims within
/// moments (a few reads), so a hold this old belongs to a route that stopped part way, and a new press may take the attempt.
export const NEXT_HOLD_SECONDS = 60;

/// What the control plane reports to approval-core as the running attempt when no attempt holds the task.
/// approval-core reads a missing attempt as unknown and lets a stamped request through, but here it is known that
/// nothing runs, so a request asked in an attempt that has ended must be refused as `attempt_ended`. Attempt ids are
/// UUIDs, so no attempt can ever be called this.
export const NO_ATTEMPT = "none";

/// The most one agent event may take, serialized. The task's log keeps its last MAX_EVENTS entries in one stored
/// value, which may not pass 2 MB; at this size a full log stays well inside it.
export const MAX_AGENT_EVENT_BYTES = 8 * 1024;
export const MAX_EVENTS_PER_REPORT = 100;
/// The most the control plane appends for an outpost at once: a browser step's outcome is two events.
export const MAX_OUTPOST_EVENTS = 10;
/// Why an attempt ended, as a code a person never writes free text into.
export const REASON_CODE = /^[a-z][a-z0-9_]{0,63}$/;

export const OUTPOST_ROW = "outpostRow:";
/// A row's close time when the control plane names none: a browser step's own time in the vault (`STEP_TTL_MS`).
export const DEFAULT_OUTPOST_ROW_OPEN_MS = 120_000;
/// The latest close time a row may be given, so no value keeps a row running for long.
export const MAX_OUTPOST_ROW_OPEN_MS = 10 * 60_000;
/// How long an ended row's record is kept past its close time, so a report that the vault held just in time and that
/// lands after the close still finds the row ended. A report lands in the request that holds it, so this is ample.
export const OUTPOST_ROW_KEEP_MS = 10 * 60_000;
/// Row records one task keeps at once, running or ended within their keep time. A batch that would open more is
/// refused whole (`too_many_rows`); the step is handed out all the same, and its report lands its row whole: a row that
/// starts and ends in one batch counts against `MAX_OUTPOST_ROWS + MAX_OUTPOST_ENDED_HEADROOM` instead.
export const MAX_OUTPOST_ROWS = 100;
/// How many rows beyond MAX_OUTPOST_ROWS a task keeps when they arrive already ended, so a report always lands.
export const MAX_OUTPOST_ENDED_HEADROOM = 100;
/// The longest call id a row is kept under.
export const MAX_ROW_ID = 128;

/// The most one draft may take, serialized. A reply, a post or a day's summary is far shorter, and the bound keeps
/// every draft one small stored value.
export const MAX_DRAFT_BYTES = 16 * 1024;
export const DRAFT_FIELDS: ReadonlySet<string> = new Set(["member", "job", "text", "about", "send"]);
export const ABOUT_KEY = /^[a-z][A-Za-z0-9]{0,31}$/;
export const ABOUT_ID = /^[A-Za-z0-9._:-]{1,128}$/;
export const MAX_ABOUT = 8;

/// A standing allowance's id as routine-store.ts mints it (`alw-` and a UUID).
export const ALLOWANCE_ID = /^alw-[0-9a-f-]{36}$/;
