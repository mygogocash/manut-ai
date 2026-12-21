import type { Fact, Memory, OwnerCard, People, ReplyAction, ShopQuestions, WorkerJobsPage } from "../../api";

/// What the console never holds. The spec for the operator console (docs/design/redesign/flows/weblinks.md) says it "never shows
/// message text, customer names or files; only counts, states and reasons". The API sends the words along with the figures on five
/// reads and has no way to ask for less (each takes only a shop: docs/pilot-api.md), so the console drops the words the moment an
/// answer arrives, inside the loader. The same goes for words the team keeps but does not use because they look like they hold a
/// password or a PIN, a card number or a full ID number (item 378): they are the owner's to see, on the owner's own screens. A page, a test or a later change can then never draw what was never kept, which is stronger
/// than a page that merely chooses not to draw it. Each function but one keeps the shape of what it was given, with the words
/// emptied, so the pages that read the figures need no second type. The one is a shop's replies, which One shop lists a row at a time
/// and so keeps as only the fields it names (`heldReplies`).
///
/// This lessens what the browser keeps, not what travels: the words are still in the answer on the wire until the API offers a read
/// without them (the pull request's "Needs the owner").

/// What the console keeps of a reply: which one it is, its state, when it was proposed, and where the owner's card about it stands on
/// LINE. That is all One shop draws of a reply (the approvals waiting, by age, each with its card), and all a send of the card again
/// names.
export type HeldReply = Pick<ReplyAction, "actionId" | "state" | "proposedAt" | "ownerCard">;

/// The replies a shop has had proposed, as the console keeps them (`HeldReply`). Each is built afresh from those fields alone, and not
/// copied with its words emptied, because what is kept is then what is named here and nothing else: not the words, which the API
/// sends today, not a customer's name or message, should a later API add one, and not the approval link, which the console no longer
/// offers to copy. The card is rebuilt from its own fields for the same reason.
export function heldReplies(actions: readonly ReplyAction[]): HeldReply[] {
  return actions.map((action) => {
    const held: HeldReply = { actionId: action.actionId, state: action.state, proposedAt: action.proposedAt };
    if (action.ownerCard) held.ownerCard = heldCard(action.ownerCard);
    return held;
  });
}

/// A card's state, its attempts and their times, and the reason code of the latest push that did not go through.
function heldCard(card: OwnerCard): OwnerCard {
  const held: OwnerCard = { state: card.state, attempts: card.attempts, lastTriedAt: card.lastTriedAt };
  if (card.sentAt !== undefined) held.sentAt = card.sentAt;
  if (card.reason !== undefined) held.reason = card.reason;
  return held;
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

/// Why the API says the team keeps a fact but does not use it (item 378: `notUsed` on a fact or on a first-week answer), or null
/// when it says nothing. Any value it sends counts, one this console cannot read included (as "other"), so a fact is never shown
/// as used, and its words are never kept, because its reason could not be read.
export function notUsedReasonOf(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : "other";
}

/// A shop's memory without the words of each fact the team keeps but does not use (item 378, `notUsedReasonOf`): its id, state,
/// source and reason stay, which are all the Memory page draws of it and all a relayed Forget names. Whoever said it, a customer
/// or the owner, the words go.
export function withoutNotUsedWords(memory: Memory): Memory {
  return { ...memory, facts: memory.facts.map((fact) => (notUsedReasonOf(fact.notUsed) === null ? fact : { ...fact, text: "" })) };
}

/// A shop's first-week questions without the words of an answer whose fact the team keeps but does not use (item 378, the
/// answer's `notUsed`). The question's own words stay: they are the template's. An answer the owner had forgotten holds no
/// words already (`text: null`) and keeps saying so.
export function withoutNotUsedAnswerWords(questions: ShopQuestions): ShopQuestions {
  return {
    ...questions,
    questions: questions.questions.map((question) =>
      question.answer && question.answer.text !== null && notUsedReasonOf(question.answer.notUsed) !== null
        ? { ...question, answer: { ...question.answer, text: "" } } : question),
  };
}

/// A shop's people without the notes helpers passed on to the owner. A note goes with a request the helper may not decide, and is
/// often about what a customer asked for; who passed it on, when, and which kind of request it was are what the console keeps.
export function withoutNoteWords(people: People): People {
  return { ...people, passedOn: people.passedOn.map((passed) => ({ ...passed, note: "" })) };
}
