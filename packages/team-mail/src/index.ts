/// Mail between the members of a team: what lets one ask another while it works, and get the answer back.
///
/// Plain TypeScript with no runtime dependencies, so the live service (in the workspace's Durable Object) and Practice (in
/// memory) run the same rules. Nothing uses it yet: item 385b puts it behind the live service.
///
/// What it promises, with the test that holds each:
///
/// - A message the same sender sends twice under one key is one message for as long as it is kept. It goes only with its whole
///   talk, once that talk is over and is the one that goes to make room (`MAX_DELIVERIES`); then its key is new again. One
///   message is worked on once (`test/mail-contract.ts`, `test/limits.test.ts`).
/// - Whoever asks hears back exactly once from each member asked, when that member's work is done, failed or was
///   cancelled. While that member waits for others the answer waits too (`test/answers.test.ts`).
/// - Members stop after `MAX_UNATTENDED` messages in one talk until a person writes in it, so no talk goes round for
///   ever (`test/talk.property.test.ts`).
/// - A workspace's mail is never read or changed through another workspace's (`test/mail-contract.ts`).
///
/// It is lifted from OpenBot's last Apache-2.0 copy; `mail.ts` says from which files and what changed.

export * from "./types";
export * from "./limits";
export * from "./storage";
export { MailUnreadable } from "./records";
export { TeamMail } from "./mail";
