/// The questions the mail asks of itself before it acts. Each one only reads. Those about a queue and its order started from
/// OpenBot's mailbox (see `mail.ts` for the source and the licence).

import { MAX_DELIVERIES } from "./limits";
import type { StoredDelivery, StoredMail, StoredMessage } from "./records";
import type { DeliveryStatus } from "./types";

export interface Copy {
  readonly message: StoredMessage;
  readonly delivery: StoredDelivery;
}

export const isActive = (status: DeliveryStatus) => status === "starting" || status === "running";
export const isOver = (status: DeliveryStatus) => status !== "queued" && !isActive(status);
export const isBy = (message: StoredMessage, memberId: string) =>
  message.from.kind === "member" && message.from.memberId === memberId;

export function copiesTo(mail: StoredMail, memberId: string): Copy[] {
  return mail.messages.flatMap((message) =>
    message.deliveries.filter((delivery) => delivery.to === memberId).map((delivery) => ({ message, delivery })));
}

/// What waits for a member, in the order it will be read. The sort is stable, so two with the same order stay as sent.
export function waitingFor(mail: StoredMail, memberId: string): Copy[] {
  return copiesTo(mail, memberId)
    .filter(({ delivery }) => delivery.status === "queued")
    .sort((left, right) => left.delivery.order - right.delivery.order);
}

/// Each waiting copy's place in its recipient's queue, from 1.
export function positions(mail: StoredMail): Map<string, number> {
  const members = new Set(mail.messages.flatMap((message) => message.deliveries.map((delivery) => delivery.to)));
  const places = new Map<string, number>();
  for (const member of members) {
    waitingFor(mail, member).forEach(({ delivery }, index) => places.set(delivery.id, index + 1));
  }
  return places;
}

/// The message a member's turn was started with, or undefined for a turn the mail did not start.
export function startedWith(mail: StoredMail, memberId: string, turnId: string): Copy | undefined {
  return copiesTo(mail, memberId).find(({ delivery }) => delivery.turnId === turnId);
}

/// The piece of work a message belongs to for the member that reads it, by the id of the message that asked for the work.
///
/// An answer goes on with whatever the member was on when it asked, so ten answers later it is still the same work. Any
/// other message is new work.
export function lineFrom(mail: StoredMail, read: StoredMessage): string {
  if (read.outcome === null) return read.id;
  const question = mail.messages.find((message) => message.id === read.replyTo);
  return question?.line ?? read.id;
}

/// The piece of work a member is on in a turn. A turn the mail did not start is a job of the member's own, with a line of
/// its own: no message has such an id, so nobody in the mail is ever owed an answer for it.
export function lineOf(mail: StoredMail, memberId: string, turnId: string): string {
  const started = startedWith(mail, memberId, turnId);
  return started ? lineFrom(mail, started.message) : `turn:${turnId}`;
}

/// The members whose answers are still to come in one piece of a member's work, or have come and are still to be read.
///
/// Until there are none the work is not done, so its answer does not go back yet. OpenBot sent back whatever the first turn
/// ended with, which for a member that had asked somebody else was "I have asked", and never what it then found out.
export function stillToCome(mail: StoredMail, memberId: string, line: string): string[] {
  const names = new Set<string>();
  for (const question of mail.messages) {
    if (question.line !== line || !isBy(question, memberId)) continue;
    for (const { to, status } of question.deliveries) {
      const answer = isOver(status)
        ? mail.messages.find((message) => message.outcome !== null && message.replyTo === question.id && isBy(message, to))
        : undefined;
      if (!answer?.deliveries.every((delivery) => isOver(delivery.status))) names.add(to);
    }
  }
  return [...names];
}

/// How many times members have written to each other in a talk since a person last wrote in it. A message to three members
/// counts three times, because each of the three does work the workspace pays for.
export function unattended(mail: StoredMail, talkId: string): number {
  let count = 0;
  for (const message of mail.messages) {
    if (message.talkId !== talkId) continue;
    count = message.from.kind === "person" ? 0 : count + message.deliveries.length;
  }
  return count;
}

/// The talks to drop so that `needed` more copies fit, or null when they cannot fit. Only a talk whose every copy is over
/// may go, whole, and never the talk that is being written in; the one that has been quiet for longest goes first.
export function talksToDrop(mail: StoredMail, needed: number, writingIn: string): ReadonlySet<string> | null {
  let excess = mail.messages.reduce((sum, message) => sum + message.deliveries.length, needed) - MAX_DELIVERIES;
  const talks = new Map<string, { size: number; over: boolean }>();
  for (const { talkId, deliveries } of mail.messages) {
    const talk = talks.get(talkId) ?? { size: 0, over: true };
    // Taken out and put back, so that the map ends in the order of each talk's last message.
    talks.delete(talkId);
    talks.set(talkId, {
      size: talk.size + deliveries.length,
      over: talk.over && deliveries.every((delivery) => isOver(delivery.status)),
    });
  }
  const drop = new Set<string>();
  for (const [talkId, talk] of talks) {
    if (excess <= 0) break;
    if (!talk.over || talkId === writingIn) continue;
    drop.add(talkId);
    excess -= talk.size;
  }
  return excess <= 0 ? drop : null;
}
