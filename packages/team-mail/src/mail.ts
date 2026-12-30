// Lifted from OpenBot (openbot-hub/openbot at a6fe240209e5, v0.1.11, 20 Aug 2026: `src/backend/mailbox-store.ts`, and
// `#relayAgentResult` with the end of a turn in `src/backend/agent-service.ts`), Apache License 2.0, Copyright 2026 Norbert
// Bodziony. The licence and its NOTICE are carried in `apps/desktop/THIRD_PARTY_NOTICES.md`. Changed here:
//
// - The mail belongs to one workspace and sits on a storage port (`storage.ts`) in place of a database and a folder.
// - Files, pictures, reactions, a message pushed into a turn that is already running, and deleting a helper are left out.
// - A refusal is a code, not an English sentence.
// - An answer goes back by itself when the work is done, and that is the only way to answer (`#close`). There a helper
//   also answered with a tool, so one that asked a second helper on the way could answer too early, twice or never.
// - Members may write to each other only so many times before a person says something (`MAX_UNATTENDED`).
// - Only what a person wrote can be edited, and only while nobody has begun to read it.

import {
  MAX_ID_CHARS, MAX_LISTED, MAX_PAUSED, MAX_RECIPIENTS, MAX_TEXT_CHARS, MAX_UNATTENDED, MAX_WORKSPACE_ID_CHARS,
} from "./limits";
import { deleteText, readMail, readText, writeMail, writeText, type StoredMail, type StoredMessage } from "./records";
import {
  copiesTo, isActive, isBy, lineFrom, lineOf, positions, startedWith, stillToCome, talksToDrop, unattended, waitingFor,
  type Copy,
} from "./rules";
import type { MailKv, MailStorage } from "./storage";
import type {
  CancelResult, ChangeRefusal, ChangeResult, Closed, Delivery, Exchange, FinishResult, MemberMessage, Outcome, PersonMessage,
  Queue, Receipt, SendRefusal, SendResult, TurnEnd,
} from "./types";

/// The mail between the members of one workspace's team.
///
/// Each member has a queue and reads one message at a time, in order. A message to several members is one message with a
/// copy for each. Everything a method does happens in one step of the storage, so two callers never take the same message
/// and a step that fails changes nothing. Whether a member may be asked at all, may start now, or may do what it was asked
/// is for the caller to check: the mail knows no roster, no pause of the team and no powers.
///
/// Words are kept as they are given. The caller masks them first, as the chat does (`@manut/mask-secrets`).
export class TeamMail {
  readonly #storage: MailStorage;
  readonly #workspaceId: string;
  readonly #now: () => number;
  readonly #newId: () => string;

  constructor(
    storage: MailStorage,
    workspaceId: string,
    options: { readonly now?: () => number; readonly newId?: () => string } = {},
  ) {
    requireId(workspaceId, MAX_WORKSPACE_ID_CHARS);
    this.#storage = storage;
    this.#workspaceId = workspaceId;
    this.#now = options.now ?? (() => Date.now());
    this.#newId = options.newId ?? (() => crypto.randomUUID());
  }

  /// Puts a message in the queue of each member it is for. The same key from the same sender is the same message, however
  /// often it comes and whatever it then says: it is sent once, and the answer says where it stands now.
  ///
  /// A key is known for as long as its message is kept (`MAX_DELIVERIES`).
  send(input: PersonMessage | MemberMessage): SendResult {
    return this.#storage.transaction((kv): SendResult => {
      const { from } = input;
      const ids = from.kind === "person" ? [input.key, from.personId] : [input.key, from.memberId, from.turnId];
      if (!ids.every((id) => isId(id))) return refuse("invalid_id");
      const mail = readMail(kv, this.#workspaceId);
      const sent = mail.messages.find((message) => message.key === input.key && isFrom(message, input));
      if (sent) return { ok: true, first: false, receipt: receiptOf(mail, sent) };

      const to = [...new Set(input.to)];
      if (to.length === 0) return refuse("no_recipient");
      if (to.length > MAX_RECIPIENTS) return refuse("too_many_recipients");
      if (!to.every((id) => isId(id))) return refuse("invalid_id");
      const text = input.text.trim();
      const wrong = wrongText(text);
      if (wrong) return refuse(wrong);

      const id = this.#newId();
      const place = from.kind === "person"
        ? this.#placeOfPersons(mail, id, input.replyTo)
        : this.#placeOfMembers(mail, id, from.memberId, from.turnId, to);
      if (typeof place === "string") return refuse(place);
      if (!this.#makeRoom(kv, mail, to.length, place.talkId)) return refuse("mail_full");

      const message = this.#add(kv, mail, to, text, {
        id,
        key: input.key,
        from: from.kind === "person" ? { kind: "person", personId: from.personId } : { kind: "member", memberId: from.memberId },
        turnId: from.kind === "person" ? null : from.turnId,
        outcome: null,
        outcomeReason: null,
        cut: false,
        ...place,
      });
      writeMail(kv, mail);
      return { ok: true, first: true, receipt: receiptOf(mail, message) };
    });
  }

  /// Takes the next message a member should read and ties it to the turn that will work on it. Null when nothing waits, when
  /// the member is on something already, or when its queue is held.
  ///
  /// A turn id is for one message. Asking again with the same one gives the same message back for as long as its work has
  /// not begun, so a caller that lost the first answer can ask again and nothing is taken twice.
  startNext(memberId: string, turnId: string): Delivery | null {
    requireId(memberId);
    requireId(turnId);
    return this.#storage.transaction((kv) => {
      const mail = readMail(kv, this.#workspaceId);
      const taken = startedWith(mail, memberId, turnId);
      if (taken) return taken.delivery.status === "starting" ? this.#view(kv, mail, taken) : null;
      if (mail.paused.includes(memberId)) return null;
      if (copiesTo(mail, memberId).some(({ delivery }) => isActive(delivery.status))) return null;
      const next = waitingFor(mail, memberId)[0];
      if (!next) return null;
      next.delivery.status = "starting";
      next.delivery.turnId = turnId;
      writeMail(kv, mail);
      return this.#view(kv, mail, next);
    });
  }

  /// Says that work on the message has begun. True when it is under way now, whoever said so first.
  markRunning(memberId: string, turnId: string): boolean {
    return this.#onActive(memberId, turnId, (kv, mail, { delivery }) => {
      if (delivery.status === "running") return true;
      delivery.status = "running";
      writeMail(kv, mail);
      return true;
    });
  }

  /// Puts a message back at the front of the queue, for a start that was refused before anything ran (the team is paused, a
  /// limit was reached). False once work on it has begun, since that is never repeated by itself.
  putBack(memberId: string, turnId: string): boolean {
    return this.#onActive(memberId, turnId, (kv, mail, { delivery }) => {
      if (delivery.status !== "starting") return false;
      const first = waitingFor(mail, memberId)[0];
      if (first) delivery.order = Math.min(delivery.order, first.delivery.order - 1);
      delivery.status = "queued";
      delivery.turnId = null;
      writeMail(kv, mail);
      return true;
    });
  }

  /// Ends a member's turn. When another member had asked for the work and it is done, the answer goes into that member's
  /// queue here, in the same step, so an end that is kept is an answer that is sent. Ending a turn twice does nothing.
  finishTurn(memberId: string, turnId: string, end: TurnEnd): FinishResult {
    requireId(memberId);
    requireId(turnId);
    return this.#storage.transaction((kv): FinishResult => {
      const mail = readMail(kv, this.#workspaceId);
      const found = startedWith(mail, memberId, turnId);
      if (!found || !isActive(found.delivery.status)) return { ended: false };
      const reason = end.status === "completed" ? null : codeOf(end.reason);
      found.delivery.status = end.status;
      found.delivery.reason = reason;
      const closed = this.#close(kv, mail, memberId, found.message, {
        turnId, outcome: end.status, reason, text: end.status === "completed" ? end.text.trim() : "",
      });
      writeMail(kv, mail);
      return { ended: true, ...closed };
    });
  }

  /// Takes a waiting message out of a member's queue, at a person's word. A member that had asked is told that it was
  /// cancelled, so it does not wait for an answer that will not come. Taking it out twice is taking it out once.
  cancel(memberId: string, deliveryId: string): CancelResult {
    return this.#storage.transaction((kv): CancelResult => {
      const mail = readMail(kv, this.#workspaceId);
      const found = copiesTo(mail, memberId).find(({ delivery }) => delivery.id === deliveryId);
      if (!found) return { ok: false, reason: "not_found" };
      if (found.delivery.status === "cancelled") return { ok: true, waitsFor: [], answer: null };
      if (found.delivery.status !== "queued") return { ok: false, reason: "already_started" };
      found.delivery.status = "cancelled";
      const closed = this.#close(kv, mail, memberId, found.message, {
        turnId: null, outcome: "cancelled", reason: null, text: "",
      });
      writeMail(kv, mail);
      return { ok: true, ...closed };
    });
  }

  /// Changes the words of a waiting message, for everyone it is for.
  edit(memberId: string, deliveryId: string, text: string): ChangeResult {
    return this.#storage.transaction((kv): ChangeResult => {
      const mail = readMail(kv, this.#workspaceId);
      const found = copiesTo(mail, memberId).find(({ delivery }) => delivery.id === deliveryId);
      if (!found || found.delivery.status === "cancelled") return refuseChange("not_found");
      if (found.message.from.kind !== "person") return refuseChange("not_by_a_person");
      // One message has one text. Once anyone has begun to read it, changing it would change what they were told.
      if (found.message.deliveries.some(({ status }) => status !== "queued" && status !== "cancelled")) {
        return refuseChange("already_started");
      }
      const words = text.trim();
      const wrong = wrongText(words);
      if (wrong) return refuseChange(wrong);
      writeText(kv, this.#workspaceId, found.message, words);
      return { ok: true };
    });
  }

  /// Puts what waits for a member in another order. It takes every waiting copy exactly once (`Queue.waiting`), so an order
  /// read before something was sent, started or cancelled is refused instead of guessed at.
  reorder(memberId: string, deliveryIds: readonly string[]): ChangeResult {
    return this.#storage.transaction((kv): ChangeResult => {
      const mail = readMail(kv, this.#workspaceId);
      const waiting = new Map(waitingFor(mail, memberId).map(({ delivery }) => [delivery.id, delivery]));
      if (deliveryIds.length !== waiting.size || new Set(deliveryIds).size !== waiting.size) return refuseChange("stale");
      if (!deliveryIds.every((id) => waiting.has(id))) return refuseChange("stale");
      deliveryIds.forEach((id, index) => {
        waiting.get(id)!.order = index;
      });
      writeMail(kv, mail);
      return { ok: true };
    });
  }

  /// Holds a member's queue, or lets it go: what a person wants after pressing Stop, so that the next message does not start
  /// at once. It is not the team's own pause, which the caller checks before it starts anybody.
  setPaused(memberId: string, paused: boolean): void {
    requireId(memberId);
    this.#storage.transaction((kv) => {
      const mail = readMail(kv, this.#workspaceId);
      if (mail.paused.includes(memberId) === paused) return;
      // Going on as if the queue were held would let the member start, so this one fails aloud.
      if (paused && mail.paused.length >= MAX_PAUSED) throw new RangeError("Too many queues are held at one time.");
      mail.paused = paused ? [...mail.paused, memberId] : mail.paused.filter((id) => id !== memberId);
      writeMail(kv, mail);
    });
  }

  /// What a member is on now and what waits for it, the first MAX_LISTED of them with their words, and the ids of all that
  /// waits, of which there are never more than the mail holds.
  queue(memberId: string): Queue {
    return this.#storage.transaction((kv) => {
      const mail = readMail(kv, this.#workspaceId);
      const active = copiesTo(mail, memberId).filter(({ delivery }) => isActive(delivery.status));
      const waiting = waitingFor(mail, memberId);
      const copies = [...active, ...waiting];
      const places = positions(mail);
      return {
        memberId,
        paused: mail.paused.includes(memberId),
        total: copies.length,
        deliveries: copies.slice(0, MAX_LISTED).map((copy) => this.#view(kv, mail, copy, places)),
        waiting: waiting.map(({ delivery }) => delivery.id),
      };
    });
  }

  /// One copy of a message, or null when this workspace's mail does not have it.
  delivery(deliveryId: string): Delivery | null {
    return this.#storage.transaction((kv) => {
      const mail = readMail(kv, this.#workspaceId);
      for (const message of mail.messages) {
        const delivery = message.deliveries.find(({ id }) => id === deliveryId);
        if (delivery) return this.#view(kv, mail, { message, delivery });
      }
      return null;
    });
  }

  /// Every copy that was taken and never ended. After a restart the caller asks what became of each turn and ends it with
  /// what it learns, or as `interrupted` when nobody knows. Nothing here starts one again.
  unfinished(): Delivery[] {
    return this.#storage.transaction((kv) => {
      const mail = readMail(kv, this.#workspaceId);
      const places = positions(mail);
      return mail.messages.flatMap((message) => message.deliveries
        .filter((delivery) => isActive(delivery.status))
        .map((delivery) => this.#view(kv, mail, { message, delivery }, places)));
    });
  }

  /// The members a member is waiting for in the work it was on in this turn. A job of the member's own asks here whether it
  /// is done, since the mail did not start it and so does not end it.
  waitsFor(memberId: string, turnId: string): string[] {
    return this.#storage.transaction((kv) => {
      const mail = readMail(kv, this.#workspaceId);
      return stillToCome(mail, memberId, lineOf(mail, memberId, turnId));
    });
  }

  /// What a member wrote to others and what others wrote to it, the newest MAX_LISTED in the order they were sent, each
  /// with where every copy stands now.
  exchanges(memberId: string): Exchange[] {
    return this.#storage.transaction((kv) => {
      const mail = readMail(kv, this.#workspaceId);
      const places = positions(mail);
      return mail.messages
        .filter((message) => isBy(message, memberId) || message.deliveries.some(({ to }) => to === memberId))
        .slice(-MAX_LISTED)
        .map((message): Exchange => {
          const mine = message.deliveries.find(({ to }) => to === memberId);
          return {
            direction: mine ? "incoming" : "outgoing",
            messageId: message.id,
            talkId: message.talkId,
            from: message.from,
            text: readText(kv, this.#workspaceId, message),
            cut: message.cut,
            replyTo: message.replyTo,
            outcome: message.outcome,
            turnId: mine ? mine.turnId : message.turnId,
            deliveries: message.deliveries.map(({ id, to, status, reason }) =>
              ({ id, to, status, position: places.get(id) ?? null, reason })),
            createdAt: message.createdAt,
          };
        });
    });
  }

  /// Where a person's message goes: into the talk it answers, or a new one.
  #placeOfPersons(mail: StoredMail, id: string, replyTo: string | undefined): Place | SendRefusal {
    if (replyTo === undefined) return { talkId: id, line: null, replyTo: null };
    const answered = mail.messages.find((message) => message.id === replyTo);
    return answered ? { talkId: answered.talkId, line: null, replyTo } : "unknown_message";
  }

  /// Where a member's question goes: into the talk its turn is part of, so that a run of questions counts as one talk
  /// whatever the member says about it.
  #placeOfMembers(mail: StoredMail, id: string, memberId: string, turnId: string, to: readonly string[]): Place | SendRefusal {
    if (to.includes(memberId)) return "to_itself";
    const started = startedWith(mail, memberId, turnId);
    if (started && started.delivery.status !== "running") return "turn_not_running";
    const talk = started?.message ?? mail.messages.find((message) => isBy(message, memberId) && message.turnId === turnId);
    const talkId = talk?.talkId ?? id;
    if (unattended(mail, talkId) + to.length > MAX_UNATTENDED) return "person_needed";
    return { talkId, line: lineOf(mail, memberId, turnId), replyTo: null };
  }

  /// What happens when a member is done with a message, however that came about.
  ///
  /// While it still waits for others the work is not over, so nothing goes back: their answers will start it again. Nor is it
  /// over while the member is on the question itself, when a person takes an answer it was to read out of its queue: the end
  /// of that turn is what goes back. Then the answer goes to the member that asked, once, with how the work ended. A member
  /// that did not ask gets nothing, and an answer is itself never answered, so this always comes to an end.
  #close(
    kv: MailKv,
    mail: StoredMail,
    memberId: string,
    read: StoredMessage,
    end: { readonly turnId: string | null; readonly outcome: Outcome; readonly reason: string | null; readonly text: string },
  ): Closed {
    const line = lineFrom(mail, read);
    const waitsFor = stillToCome(mail, memberId, line);
    if (waitsFor.length > 0) return { waitsFor, answer: null };
    const question = mail.messages.find((message) => message.id === line);
    if (question?.from.kind !== "member" || question.outcome !== null) return { waitsFor, answer: null };
    if (question.deliveries.some(({ to, status }) => to === memberId && isActive(status))) return { waitsFor, answer: null };
    const letters = [...end.text];
    const cut = letters.length > MAX_TEXT_CHARS;
    const answer = this.#add(kv, mail, [question.from.memberId], cut ? letters.slice(0, MAX_TEXT_CHARS).join("") : end.text, {
      id: this.#newId(),
      key: null,
      from: { kind: "member", memberId },
      turnId: end.turnId,
      replyTo: question.id,
      outcome: end.outcome,
      outcomeReason: end.reason,
      cut,
      talkId: question.talkId,
      line: null,
    });
    return { waitsFor, answer: receiptOf(mail, answer) };
  }

  /// Adds a message at the end, with a waiting copy for each recipient behind whatever already waits for it.
  #add(
    kv: MailKv,
    mail: StoredMail,
    to: readonly string[],
    text: string,
    message: Omit<StoredMessage, "createdAt" | "deliveries">,
  ): StoredMessage {
    const added: StoredMessage = {
      ...message,
      createdAt: this.#now(),
      deliveries: to.map((member) => ({
        id: this.#newId(),
        to: member,
        order: 1 + copiesTo(mail, member).reduce((last, { delivery }) => Math.max(last, delivery.order), -1),
        status: "queued",
        turnId: null,
        reason: null,
      })),
    };
    mail.messages.push(added);
    writeText(kv, this.#workspaceId, added, text);
    return added;
  }

  /// Drops finished talks until `needed` more copies fit. False, with nothing dropped, when they cannot.
  #makeRoom(kv: MailKv, mail: StoredMail, needed: number, writingIn: string): boolean {
    const drop = talksToDrop(mail, needed, writingIn);
    if (!drop) return false;
    for (const message of mail.messages) if (drop.has(message.talkId)) deleteText(kv, this.#workspaceId, message);
    mail.messages = mail.messages.filter((message) => !drop.has(message.talkId));
    return true;
  }

  #onActive(memberId: string, turnId: string, step: (kv: MailKv, mail: StoredMail, copy: Copy) => boolean): boolean {
    requireId(memberId);
    requireId(turnId);
    return this.#storage.transaction((kv) => {
      const mail = readMail(kv, this.#workspaceId);
      const found = startedWith(mail, memberId, turnId);
      return found && isActive(found.delivery.status) ? step(kv, mail, found) : false;
    });
  }

  #view(kv: MailKv, mail: StoredMail, { message, delivery }: Copy, places = positions(mail)): Delivery {
    return {
      id: delivery.id,
      workspaceId: this.#workspaceId,
      messageId: message.id,
      talkId: message.talkId,
      from: message.from,
      to: delivery.to,
      text: readText(kv, this.#workspaceId, message),
      cut: message.cut,
      replyTo: message.replyTo,
      outcome: message.outcome,
      outcomeReason: message.outcomeReason,
      status: delivery.status,
      position: places.get(delivery.id) ?? null,
      turnId: delivery.turnId,
      reason: delivery.reason,
      createdAt: message.createdAt,
    };
  }
}

type Place = Pick<StoredMessage, "talkId" | "line" | "replyTo">;

function receiptOf(mail: StoredMail, message: StoredMessage): Receipt {
  const places = positions(mail);
  return {
    messageId: message.id,
    talkId: message.talkId,
    deliveries: message.deliveries.map(({ id, to, status }) => ({ id, to, status, position: places.get(id) ?? null })),
  };
}

const refuse = (reason: SendRefusal): SendResult => ({ ok: false, reason });
const refuseChange = (reason: ChangeRefusal): ChangeResult => ({ ok: false, reason });

const isId = (value: unknown, most = MAX_ID_CHARS) => typeof value === "string" && value.length > 0 && value.length <= most;

/// An id the caller made up is a mistake in the caller, and one that got into the record would make it unreadable.
function requireId(value: unknown, most = MAX_ID_CHARS): void {
  if (!isId(value, most)) throw new TypeError("The team's mail was given an id that is empty or too long.");
}

function isFrom(message: StoredMessage, { from }: PersonMessage | MemberMessage): boolean {
  return from.kind === "person"
    ? message.from.kind === "person" && message.from.personId === from.personId
    : isBy(message, from.memberId);
}

function wrongText(text: string): "empty_text" | "text_too_long" | null {
  if (text === "") return "empty_text";
  return [...text].length > MAX_TEXT_CHARS ? "text_too_long" : null;
}

/// A reason is kept only when it is a code, so an error's own message, which can hold anything, never gets into the mail.
const codeOf = (reason: string) => (/^[a-z][a-z0-9_]{0,63}$/.test(reason) ? reason : "unknown");
