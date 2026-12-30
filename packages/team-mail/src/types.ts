/// What goes through the mail, as its callers see it. How it is stored is `records.ts`'s business. The shapes started from
/// OpenBot's (see `mail.ts` for the source and the licence).

/// Who wrote a message: a person of the workspace, or one of its team members. A member's message never passes for a
/// person's, so whatever only a person may do (say yes, or let a long talk go on) can be told from this alone.
export type Sender =
  | { readonly kind: "person"; readonly personId: string }
  | { readonly kind: "member"; readonly memberId: string };

/// How one recipient's copy of a message stands.
///
/// - `queued`: it waits. `starting`: it was taken and nothing has run for it yet, so it may still be put back.
/// - `running`: work on it has begun. From here on it is never started again by itself, because nobody can say how much of
///   that work had already happened.
/// - `completed`, `failed`, `interrupted`: how the work on it ended. `cancelled`: a person took it out of the queue.
export type DeliveryStatus = "queued" | "starting" | "running" | "completed" | "failed" | "interrupted" | "cancelled";

/// The ways a delivery can be over, which is also what an answer says about the work behind it.
export type Outcome = "completed" | "failed" | "interrupted" | "cancelled";

/// One recipient's copy of a message, with the message itself.
export interface Delivery {
  readonly id: string;
  /// Whoever acts on a delivery compares this with the workspace they are working in.
  readonly workspaceId: string;
  readonly messageId: string;
  /// The talk it belongs to: every message that came of the same first one.
  readonly talkId: string;
  readonly from: Sender;
  readonly to: string;
  readonly text: string;
  /// True for an answer that was too long to keep whole, so that nobody takes its last line for the end.
  readonly cut: boolean;
  /// The message this one answers, or null.
  readonly replyTo: string | null;
  /// Null for something a person or a member wrote. For an answer, how the work behind it ended: only a `completed` one
  /// has words.
  readonly outcome: Outcome | null;
  /// Why that work ended as it did, as a code; null when it completed, and for anything that is not an answer.
  readonly outcomeReason: string | null;
  readonly status: DeliveryStatus;
  /// 1 for the next to be read. Null once it no longer waits.
  readonly position: number | null;
  /// The turn this delivery started; null while it waits.
  readonly turnId: string | null;
  /// Why the work on this delivery ended as it did, as a code.
  readonly reason: string | null;
  readonly createdAt: number;
}

/// What a sender gets back: where its message is in each recipient's queue.
export interface Receipt {
  readonly messageId: string;
  readonly talkId: string;
  readonly deliveries: readonly {
    readonly id: string;
    readonly to: string;
    readonly status: DeliveryStatus;
    readonly position: number | null;
  }[];
}

/// A message as one member's page lists it: what it wrote to others, and what others wrote to it, each with where every
/// copy stands now.
export interface Exchange {
  readonly direction: "outgoing" | "incoming";
  readonly messageId: string;
  readonly talkId: string;
  readonly from: Sender;
  readonly text: string;
  readonly cut: boolean;
  readonly replyTo: string | null;
  readonly outcome: Outcome | null;
  /// The turn the message was written in when it is outgoing, and the turn it started when it is incoming.
  readonly turnId: string | null;
  readonly deliveries: readonly {
    readonly id: string;
    readonly to: string;
    readonly status: DeliveryStatus;
    readonly position: number | null;
    readonly reason: string | null;
  }[];
  readonly createdAt: number;
}

/// Something a person writes to the team.
export interface PersonMessage {
  /// This press of Send. The same one arriving twice is one message.
  readonly key: string;
  readonly from: { readonly kind: "person"; readonly personId: string };
  readonly to: readonly string[];
  readonly text: string;
  /// The message the person answers, if any. Answering in a talk that has gone on too long lets it go on.
  readonly replyTo?: string;
}

/// Something a member asks others while it works. There is no `replyTo`, because a member has no second way to answer:
/// the words it ends its turn with are its answer, and they go back by themselves (`finishTurn`).
///
/// The answer to it is read in a turn of its own, after this one has ended: a member is on one message at a time, so a turn
/// that stayed open to wait for an answer would wait for ever.
export interface MemberMessage {
  /// This one tool call. The same one arriving twice is one message.
  readonly key: string;
  readonly from: { readonly kind: "member"; readonly memberId: string; readonly turnId: string };
  readonly to: readonly string[];
  readonly text: string;
  readonly replyTo?: never;
}

/// Why a message was not taken. A code and never a sentence: each screen has its own words in five languages.
export type SendRefusal =
  /// An id or a key that is empty or longer than `MAX_ID_CHARS`.
  | "invalid_id"
  | "no_recipient"
  | "too_many_recipients"
  | "to_itself"
  | "empty_text"
  | "text_too_long"
  /// The message a person answers is not in this workspace's mail.
  | "unknown_message"
  /// The mail started this turn, and work in it has not begun or is already over, so a call that arrives now does nothing.
  | "turn_not_running"
  /// Members have written to each other `MAX_UNATTENDED` times in this talk since a person last did.
  | "person_needed"
  /// The workspace's mail is full of work that is not over.
  | "mail_full";

export type SendResult =
  /// `first` is false when this very message had been sent before, so a caller counts it and wakes its readers only once.
  | { readonly ok: true; readonly first: boolean; readonly receipt: Receipt }
  | { readonly ok: false; readonly reason: SendRefusal };

/// How a turn ended. A reason is a code such as `team_paused`, never a sentence.
export type TurnEnd =
  | { readonly status: "completed"; readonly text: string }
  | { readonly status: "failed" | "interrupted"; readonly reason: string };

/// What came of ending a member's work on a message.
export interface Closed {
  /// The members it still waits for in this piece of work. While there are any, nothing goes back to whoever asked.
  readonly waitsFor: readonly string[];
  /// The answer that went back, or null when no member had asked, or the member still waits for somebody or is still at work
  /// on what it was asked.
  readonly answer: Receipt | null;
}

export type FinishResult =
  /// Nothing was under way in that turn: it had already ended, or the mail never started it.
  | { readonly ended: false }
  | ({ readonly ended: true } & Closed);

/// Why a waiting message could not be changed.
export type ChangeRefusal =
  /// This member has no such message, or a person took it out of the queue.
  | "not_found"
  /// Somebody has begun to read it.
  | "already_started"
  /// What a member wrote stays what it wrote.
  | "not_by_a_person"
  | "empty_text"
  | "text_too_long"
  /// The queue has changed since the order was read.
  | "stale";

export type ChangeResult = { readonly ok: true } | { readonly ok: false; readonly reason: ChangeRefusal };
export type CancelResult = ({ readonly ok: true } & Closed) | { readonly ok: false; readonly reason: "not_found" | "already_started" };

/// What waits for one member, and what it is on now.
export interface Queue {
  readonly memberId: string;
  /// Held by a person: what waits stays where it is until it is let go.
  readonly paused: boolean;
  /// How many there are in all, which can be more than the `MAX_LISTED` that are listed.
  readonly total: number;
  /// What the member is on now, then what waits, in the order it will be read.
  readonly deliveries: readonly Delivery[];
  /// The ids of all that waits, in that order, past what is listed too. It is what `reorder` takes back, so a queue longer
  /// than the list can be put in another order.
  readonly waiting: readonly string[];
}
