import type { Fact, Memory, People, ReplyAction, WorkerJobsPage } from "../../api";

/// What the console never holds. The spec for the operator console (docs/design/redesign/flows/weblinks.md) says it "never shows
/// message text, customer names or files; only counts, states and reasons". The API sends the words along with the figures on four
/// reads and has no way to ask for less (each takes only a shop: docs/pilot-api.md), so the console drops the words the moment an
/// answer arrives, inside the loader. A page, a test or a later change can then never draw what was never kept, which is stronger
/// than a page that merely chooses not to draw it. Each function keeps the shape of what it was given, with the words emptied, so
/// the pages that read the figures need no second type.
///
/// This lessens what the browser keeps, not what travels: the words are still in the answer on the wire until the API offers a read
/// without them (the pull request's "Needs the owner").

/// The replies a shop has had proposed, without their words. `proposedAt` and the state are what a count of approvals waiting and the
/// age of the oldest are made from, and neither is kept from a reply's words.
export function withoutReplyWords(actions: readonly ReplyAction[]): ReplyAction[] {
  return actions.map((action) => ({ ...action, replyText: "" }));
}

/// A shop's worker jobs without the words of their drafts: who had each job, how it ended, what it cost and whether a draft exists
/// stay, because those are states, times and counts. A draft's words can be a reply to a customer, who may be named in it.
export function withoutDraftWords(page: WorkerJobsPage): WorkerJobsPage {
  return { ...page, jobs: page.jobs.map((job) => (job.draft === null ? job : { ...job, draft: { ...job.draft, text: "" } })) };
}

/// A shop's memory without what a customer said. A fact whose source is a customer's chat is that customer's words, and its source
/// names the chat they said it in, which identifies them: both go, whether or not the owner has since said it is true. What the owner
/// said, and what a price list, edits, orders or a connection taught the team, are the shop's own knowledge and stay.
export function withoutCustomerWords(memory: Memory): Memory {
  return {
    ...memory,
    facts: memory.facts.map((fact) =>
      fact.source.kind === "customer" ? { ...fact, text: "", source: { kind: "customer", chat: "" } } : fact),
  };
}

/// Whether a fact is what a customer said, whose words the console does not hold (`withoutCustomerWords`).
export function isCustomerFact(fact: Fact): boolean {
  return fact.source.kind === "customer";
}

/// A shop's people without the notes helpers passed on to the owner. A note goes with a request the helper may not decide, and is
/// often about what a customer asked for; who passed it on, when, and which kind of request it was are what the console keeps.
export function withoutNoteWords(people: People): People {
  return { ...people, passedOn: people.passedOn.map((passed) => ({ ...passed, note: "" })) };
}
