// What the in-process runtime starts with: Buddy and a small team, a few lines of history each, and the model list
// the picker shows. Everything here is staged but Buddy's answers, which come from the person's own coding agent
// (buddy.ts). The names follow the design canvas's team (Nam, Pim, Ton, Kit); the members' models are labelled as a
// demo so nobody reads them as a real provider, and Buddy's is whatever answers it.
import type { RoutineInput } from "@manut/routine-rules";
import type { FactSource } from "@manut/shop-memory";
import type { BotStatus, ModelProvider, Skill, SlashCommand } from "../../lib/protocol";
import type { MadeBody, MadeKind } from "../made";
import { OWNER, type ActivityEvent, type JobRecipient, type JobStage, type TraceStep } from "../mission";

export interface BotSeed {
  name: string;
  display_name: string;
  is_default: boolean;
  description: string;
  status: BotStatus;
  model: string;
  provider: string;
  reasoning: string;
}

/** The sample team's members answer with real Claude model names, so Practice shows one name for a member that matches what a chat
 *  with it says (Kit: Opus 5.5, high), and never a model that exists nowhere ("demo-careful", QA of 7 Dec). */
const DEMO_PROVIDER = "anthropic";
const STANDARD = "claude-sonnet-5-5";
const CAREFUL = "claude-opus-5-5";

export const BOT_SEED: readonly BotSeed[] = [
  // Buddy's model is whatever answers it, the person's own coding agent (host.ts reads it from buddy.ts), never a demo one
  { name: "buddy", display_name: "Manut", is_default: true, description: "Your assistant", status: "online", model: "", provider: "", reasoning: "" },
  { name: "nam", display_name: "Nam", is_default: false, description: "Customer messages", status: "online", model: STANDARD, provider: DEMO_PROVIDER, reasoning: "low" },
  { name: "pim", display_name: "Pim", is_default: false, description: "Content", status: "online", model: STANDARD, provider: DEMO_PROVIDER, reasoning: "medium" },
  { name: "ton", display_name: "Ton", is_default: false, description: "Invoices", status: "online", model: CAREFUL, provider: DEMO_PROVIDER, reasoning: "high" },
  { name: "kit", display_name: "Kit", is_default: false, description: "Engineer", status: "online", model: CAREFUL, provider: DEMO_PROVIDER, reasoning: "high" },
];

export const PROVIDERS: readonly ModelProvider[] = [{ slug: DEMO_PROVIDER, name: "Anthropic", models: [STANDARD, CAREFUL] }];
export const REASONING_LEVELS: readonly string[] = ["none", "low", "medium", "high"];

/** [role, text, seconds ago], and for an answer about one of the team's jobs the job it is about (item 325): its card opens the
 *  job's steps, or with `draft` the draft it wrote, in the canvas beside the chat. Kept short: the point is that a chat opens
 *  with something in it. */
export type HistorySeed = readonly ["user" | "assistant", string, number, { id: string; draft: boolean }?];

export const HISTORY_SEED: Readonly<Record<string, readonly HistorySeed[]>> = {
  // Buddy's welcome is in the person's language and says how Buddy answers (`buddy.hello`, host.ts): Buddy answers
  // through the coding agent on this computer, never with a staged line
  buddy: [],
  nam: [
    ["user", "Did any client ask about their project today?", 2 * 3600],
    ["assistant", "Three clients did. I drafted a reply for each and I am waiting for you before anything is sent.", 2 * 3600 - 30, { id: "weekend-replies", draft: false }],
  ],
  pim: [
    ["user", "Write a teaser for the spring launch on Instagram.", 18 * 3600 + 60],
    ["assistant", "I wrote the spring launch teaser. Nothing is posted until you approve it in Needs you.", 18 * 3600, { id: "teaser-post", draft: true }],
    ["user", "Draft a post about our new portfolio.", 5 * 3600],
    ["assistant", "Here is a first draft:\n\n> Our spring portfolio is live. Take a look at the new work this week.\n\nI will not post it until you say so.", 5 * 3600 - 40],
  ],
  ton: [["assistant", "Yesterday's invoices are sorted. Nothing needs you.", 20 * 3600]],
  kit: [],
};

/** The composer's `./` picker. */
export const SKILL_SEED: readonly Skill[] = [
  { name: "plan", description: "Break the work into steps and agree on them before doing it." },
  { name: "research", description: "Find sources, read them and answer with what they say." },
  { name: "review", description: "Check a piece of work for mistakes, worst first." },
];

/** The composer's `/` menu: the demo runtime's own scripted turns, so they can be found without reading this file. */
export const COMMAND_SEED: readonly SlashCommand[] = [
  // No "Demo:" lead and no "[fail]" hint (item 306): a person sees this menu in Practice, so each row reads as a plain command.
  // `/delegate fail` still makes the second helper fail (host.ts); only the menu stopped advertising it.
  { name: "approve", description: "The team asks before it sends something", hint: "", kind: "command", prefix: "/" },
  { name: "clarify", description: "The team asks one question", hint: "", kind: "command", prefix: "/" },
  { name: "interview", description: "The team asks several questions at once", hint: "", kind: "command", prefix: "/" },
  { name: "delegate", description: "Two helpers work side by side", hint: "", kind: "command", prefix: "/" },
  { name: "shops", description: "Requests from both of your workspaces wait in Needs you", hint: "", kind: "command", prefix: "/" },
  { name: "give", description: "Manut hands a job to a team member in this chat", hint: "", kind: "command", prefix: "/" },
];

/** Staged demo templates for `/give` in Practice (item 383n): clearly simulated, zero real external sends. */
export const GIVEN_DEMO_SEED = {
  reply: {
    kind: "reply" as const,
    member: "nam" as const,
    title: "Practice: draft client replies",
    goal: "Draft friendly replies to clients who asked about project dates.",
    firstFound: "2 waiting client messages found",
    planned: ["Draft a short reply for each client", "Check tone and dates against studio notes"],
    summary: "Practice: Nam prepared sample client replies. Nothing is sent without your approval.",
    draft: "Hi! Your updated design files are scheduled for Friday morning. Let us know if you need any tweaks before then.",
  },
  post: {
    kind: "post" as const,
    member: "pim" as const,
    title: "Practice: draft portfolio post",
    goal: "Write a short launch post for the new portfolio showcase.",
    firstFound: "recent studio projects gathered",
    planned: ["Write a short caption in your studio voice", "Keep the draft ready for your review"],
    summary: "Practice: Pim prepared a sample portfolio post draft. Nothing is published without your approval.",
    draft: "Fresh studio work is live this week. Take a look at our latest brand and web projects, and message us to book next month.",
  },
  books: {
    kind: "books" as const,
    member: "ton" as const,
    title: "Practice: invoice summary draft",
    goal: "Prepare a summary of this week's studio invoices.",
    firstFound: "weekly studio invoices collected",
    planned: ["Total paid and pending invoices", "Format the summary for your review"],
    summary: "Practice: Ton prepared a sample invoice summary. Nothing is shared or sent without your approval.",
    draft: "Weekly studio summary (Practice): 4 invoices paid, 2 pending for Friday, 0 overdue.",
  },
} as const;

/** How the scripted reply goes out, which the card says over the words (item 380b). */
const HOW = "Reply to Mali by email";
/** The reply's words, which Change may edit (item 237n); the command is always written from the words the ask holds now. */
const replyTo = (words: string): string => `${HOW}: "${words}"`;
const FIRST_WORDS = "Your logo files will arrive tomorrow morning.";

/** What the scripted approval asks for: an outward-facing action, named exactly, as every real one will be. */
export const APPROVAL_SEED = {
  title: "Send a reply to a client",
  words: FIRST_WORDS,
  how: HOW,
  command: replyTo(FIRST_WORDS),
  commandOf: replyTo,
  status: "Preparing the reply…",
  /** What Nam says once the sample approval settles: clearly labelled Practice, naming the approved words and stating nothing was sent (UX G02 #1111). */
  done: (choice: string, words: string = FIRST_WORDS) => `Practice: simulated approval (${choice}) for "${words}". Nothing was sent.`,
} as const;

export const CLARIFY_SEED = {
  status: "Checking what you meant…",
  question: "Which page should the post go on?",
  choices: ["Facebook", "Instagram"],
} as const;

export const INTERVIEW_SEED = {
  status: "Planning the spring promotion…",
  questions: [
    { qid: "q1", question: "Who is the promotion for?", choices: ["New clients", "Returning clients", "Both"] },
    { qid: "q2", question: "Where should it run?", choices: ["Email", "Facebook", "Instagram", "In person"], multi_select: true },
    { qid: "q3", question: "Anything to leave out?" },
  ],
} as const;

export const NORMAL_ANSWER =
  "Done. Here is what I found:\n\n- Three invoices are waiting to be sent\n- One client asked about project dates\n\nThis is a sample answer from the demo runtime.";

// ---- Mission Control: jobs, the activity log and the routines Pause everyone would hold --------------------------------
//
// Staged like the rest: the studio's week as the design canvas tells it (Job.dc.html, Activity.dc.html, PauseAll.dc.html),
// with its times counted back from the moment the runtime starts, so "Today" and "Yesterday" are always true of it.
// Nothing here is a payment: the canvas's refund lines are left out, because payment work waits (docs/decisions.md).

const MIN = 60;
const HOUR = 3600;
const DAY = 86_400;

/** A job as it is staged: each step as `[stage, seconds before the runtime started]`, oldest first. */
export interface JobSeed {
  id: string;
  title: string;
  goal: string;
  /** the rule the owner could keep from this job ("invoices are overdue"), or null */
  again: string | null;
  bot: string;
  steps: readonly (readonly [JobStage, number])[];
  summary: string;
  recipients: readonly JobRecipient[];
  /** integer satang; the sum of the trace's costs */
  costSatang: number;
  tookSeconds: number | null;
  trace: readonly TraceStep[];
  /** the words the member wrote for the owner to read, when the job drafted something (`Job.draft`) */
  draft?: string;
  /** the steps a still-working job will take next, in plain words (`Job.plannedSteps`, item 325c); Practice takes them one at a
   *  time and each becomes a real trace step as it is reached */
  planned?: readonly string[];
  /** what the job made that the Library page lists (item 237q): each post, page, sheet or file, with what it holds, or no body
   *  while the job is still making it. Its status and time are the job's own, read when listed. */
  made?: readonly MadeSeed[];
}

/** One thing a staged job made (runtime/made.ts). */
export interface MadeSeed {
  kind: MadeKind;
  title: string;
  body?: MadeBody;
}

const step = (tool: string, found: string, ms: number, more: Partial<Omit<TraceStep, "tool" | "found" | "ms">> = {}): TraceStep => ({
  tool,
  found,
  ms,
  costSatang: null,
  tokens: null,
  result: null,
  ...more,
});

export const JOB_SEED: readonly JobSeed[] = [
  {
    id: "late-parcels",
    title: "Replies about overdue invoices",
    goal: "Reply to clients whose invoices are overdue.",
    again: "invoices are overdue",
    bot: "nam",
    steps: [
      ["proposed", 50 * MIN],
      ["approved", 46 * MIN],
      ["sent", 46 * MIN],
      ["checked", 40 * MIN],
    ],
    summary:
      "Nam found 3 clients whose invoices were more than 2 weeks overdue, wrote each a reply with a friendly reminder and the new due day, and sent them after you approved. All three were delivered and two have been read.",
    recipients: [
      { name: "Ploy", status: "read" },
      { name: "Mint", status: "read" },
      { name: "Tee", status: "delivered" },
    ],
    costSatang: 120,
    tookSeconds: 40,
    trace: [
      step("invoices.list", "overdue > 14 days, 3 found", 800),
      step("calendar.check × 3", "new due day: Friday", 1_900),
      step("draft_reply", `${STANDARD}, 1,412 tokens`, 31_200, { costSatang: 98, tokens: 1_412 }),
      step("approval.wait", "allow once, by you", 240_000),
      step("email.send × 3", "3 accepted", 1_100),
      step("verify.delivery", "3 of 3 delivered", 5_000, { costSatang: 22, tokens: 552, result: "pass" }),
    ],
  },
  {
    id: "weekend-replies",
    title: "Replies about project dates",
    goal: "Answer the clients who asked about project dates.",
    again: "a client asks about project dates",
    bot: "nam",
    steps: [
      ["proposed", 12 * MIN],
      ["approved", 9 * MIN],
      ["working", 9 * MIN],
    ],
    summary: "Nam is replying to 3 clients who asked about project dates. 1 reply has gone out and 2 are waiting.",
    recipients: [
      { name: "Nok", status: "delivered" },
      { name: "Pan", status: "waiting" },
      { name: "Rit", status: "waiting" },
    ],
    costSatang: 45,
    tookSeconds: null,
    trace: [
      step("inbox.search", "3 clients asked about project dates", 700),
      step("draft_reply", `${STANDARD}, 903 tokens`, 18_400, { costSatang: 45, tokens: 903 }),
      step("email.send × 3", "1 of 3 accepted", 400, { result: "running" }),
    ],
  },
  {
    id: "teaser-draft",
    title: "Captions for the portfolio page",
    goal: "Write short captions for the portfolio page.",
    again: null,
    bot: "pim",
    steps: [["working", 20 * MIN]],
    summary: "Pim is writing captions for the portfolio page. Nothing goes live until you say so.",
    recipients: [],
    costSatang: 31,
    tookSeconds: null,
    trace: [step("draft_post", "first draft, 2 captions", 14_000, { costSatang: 31, tokens: 640, result: "running" })],
    planned: ["Pick the best caption for each photo", "Check the captions against your tone", "Put the captions in a draft for you"],
    made: [{ kind: "page", title: "Portfolio page captions" }],
  },
  {
    id: "daily-summary",
    title: "Daily invoice summary",
    goal: "Send me yesterday's invoices every morning.",
    again: null,
    bot: "ton",
    steps: [
      ["proposed", 3 * HOUR + 10 * MIN],
      ["approved", 3 * HOUR + 8 * MIN],
      ["sent", 3 * HOUR + 8 * MIN],
    ],
    summary: "Ton wrote yesterday's invoice summary: 6 invoices and ฿84,200. It went only to you.",
    recipients: [],
    costSatang: 14,
    tookSeconds: 9,
    trace: [
      step("invoices.list", "6 invoices yesterday", 2_100),
      step("write_summary", `${CAREFUL}, 311 tokens`, 6_900, { costSatang: 14, tokens: 311 }),
    ],
    made: [
      {
        kind: "file",
        title: "Yesterday's invoice summary",
        body: { format: "markdown", text: "# Yesterday's invoices\n\n6 invoices, ฿84,200 in all. Two are for the Riverside project.\n\nNothing is overdue." },
      },
    ],
  },
  // Item 237q3: Ton's price list, as Connected's `price_sheet` job makes one (apps/api/src/workers.ts): a sheet kept privately in
  // the Library, with the job's short draft naming it, so the Library page shows on Practice what a member's job makes there.
  {
    id: "price-list",
    title: "A price list",
    goal: "Make a price list of the design packages, kept privately in the Library.",
    again: null,
    bot: "ton",
    steps: [
      ["working", 22 * HOUR + 2 * MIN],
      ["drafted", 22 * HOUR],
    ],
    summary: "Ton made a price list of the design packages from the prices you confirmed. It is kept privately in the Library; nothing was published or sent.",
    recipients: [],
    costSatang: 22,
    tookSeconds: 14,
    trace: [step("write_price_list", `${CAREFUL}, 402 tokens`, 13_000, { costSatang: 22, tokens: 402 })],
    draft: "The price list \"design packages\" is kept privately in the Library. Nothing was published or sent.",
    made: [
      {
        kind: "sheet",
        title: "Design packages",
        body: {
          format: "rows",
          rows: [
            ["Package", "What it has", "Price (฿)"],
            ["Logo", "3 ideas, 2 rounds of changes", "18,500"],
            ["Brand kit", "Logo, colours, type and a one-page guide", "42,000"],
            ["Social pack", "12 post templates", "9,200"],
            ["Website page", "One page, written and laid out", "21,000"],
          ],
        },
      },
    ],
  },
  {
    id: "teaser-post",
    title: "Spring launch teaser post",
    goal: "Post a teaser for the spring launch on Instagram.",
    again: null,
    bot: "pim",
    steps: [["proposed", 18 * HOUR]],
    summary: "Pim wrote a teaser post for Instagram. It waits for your approval, and nothing is posted before then.",
    recipients: [],
    costSatang: 28,
    tookSeconds: 11,
    trace: [step("draft_post", `${STANDARD}, 588 tokens`, 11_000, { costSatang: 28, tokens: 588 })],
    draft: "The spring portfolio is almost here. Join the list to see it first.",
    made: [
      { kind: "post", title: "Spring launch teaser post", body: { format: "text", text: "The spring portfolio is almost here. Join the list to see it first." } },
      {
        kind: "page",
        title: "Spring launch sign-up page",
        body: { format: "html", text: "<h1>Spring portfolio</h1>\n<p>New work, out this spring. Leave your email to see it first.</p>" },
      },
    ],
  },
  {
    id: "order-status",
    title: "Project-status replies to 5 clients",
    goal: "Answer questions about where a project stands.",
    again: "a client asks where a project stands",
    bot: "nam",
    steps: [["sent", 20 * HOUR]],
    summary: "Nam answered 5 clients who asked where their projects stood. Project-status questions only: everything else waited for you.",
    recipients: [
      { name: "Ann", status: "read" },
      { name: "Bee", status: "read" },
      { name: "Chai", status: "delivered" },
      { name: "Dao", status: "delivered" },
      { name: "Em", status: "delivered" },
    ],
    costSatang: 85,
    tookSeconds: 22,
    trace: [
      step("inbox.search", "5 project questions", 900),
      step("tracker.status × 5", "5 projects found", 3_100),
      step("draft_reply", `${STANDARD}, 1,044 tokens`, 16_000, { costSatang: 85, tokens: 1_044 }),
      step("email.send × 5", "5 accepted", 2_000),
    ],
  },
  // Two jobs that ended badly (item 237o), so what a job offers next can be seen and tried: one whose send failed and sent
  // nothing, and one that sent part of its messages. Neither is retried by itself; each waits for the owner's press.
  {
    id: "deposit-reminder",
    title: "Deposit reminder to Kla",
    goal: "Remind Kla that the deposit for the logo project is due.",
    again: null,
    bot: "nam",
    steps: [
      ["proposed", 2 * HOUR + 20 * MIN],
      ["approved", 2 * HOUR + 15 * MIN],
      ["failed", 2 * HOUR + 15 * MIN],
    ],
    summary: "Nam wrote Kla a reminder about the deposit, and after you approved it the email server refused it. Nothing was sent.",
    recipients: [{ name: "Kla", status: "failed" }],
    costSatang: 18,
    tookSeconds: 12,
    trace: [
      step("invoices.find", "deposit for the logo project, due Friday", 600),
      step("draft_reply", `${STANDARD}, 402 tokens`, 9_800, { costSatang: 18, tokens: 402 }),
      step("email.send", "the email server refused it, nothing was sent", 1_400, { result: "fail" }),
    ],
  },
  {
    id: "thank-you-notes",
    title: "Thank-you notes to 3 clients",
    goal: "Thank the clients whose projects finished this week.",
    again: "a project finishes",
    bot: "nam",
    steps: [
      ["proposed", 26 * HOUR],
      ["approved", 25 * HOUR],
      ["partly", 25 * HOUR],
    ],
    summary: "Nam wrote 3 thank-you notes and sent them after you approved. 2 were delivered; the one to June bounced.",
    recipients: [
      { name: "Fon", status: "delivered" },
      { name: "Gift", status: "read" },
      { name: "June", status: "failed" },
    ],
    costSatang: 52,
    tookSeconds: 31,
    trace: [
      step("projects.list", "3 finished this week", 700),
      step("draft_reply", `${STANDARD}, 1,180 tokens`, 24_000, { costSatang: 52, tokens: 1_180 }),
      step("email.send × 3", "2 of 3 accepted; June's address bounced", 1_600, { result: "fail" }),
    ],
  },
];

/** An event as it is staged: `ago` is the seconds before the runtime started. */
export interface ActivitySeed extends Omit<ActivityEvent, "at"> {
  ago: number;
}

/** How long the shop's log keeps an event before it is deleted for good (the canvas says 12 months). */
export const ACTIVITY_KEPT_MONTHS = 12;

export const ACTIVITY_SEED: readonly ActivitySeed[] = [
  { id: "e1", ago: 30 * MIN, who: "kit", kind: "code", title: "Kit pushed 2 changes to the client portal branch", item: "kit/client-portal", job: null, approval: "No approval needed", status: "checked", where: "GitHub, project studio-site", undo: "Yes. The branch keeps every earlier version.", note: "14 tests passed. Clients see nothing until you put the page live.", text: null },
  { id: "e2", ago: 46 * MIN, who: "nam", kind: "msg", title: "Nam sent 3 email replies about overdue invoices", item: "Replies about overdue invoices", job: "late-parcels", approval: "You approved it", status: "sent", where: "Studio email", undo: "No. Sent emails can’t be unsent.", note: "To Ploy and 2 others. All three were delivered.", text: { body: "Hi Ploy, a gentle reminder that invoice 118 is now two weeks overdue. It can be paid until Friday, and I am glad to answer any question.", private: true } },
  { id: "e3", ago: 53 * MIN, who: "nam", kind: "signin", title: "Nam used the Accounting portal sign-in", item: "Accounting portal", job: null, approval: "Allowed for Nam in the vault", status: "used", where: "Vault", undo: "Nothing to undo. Nam only read invoice details.", note: "The vault typed the password in. Nam never saw it. Used to check 3 overdue invoices.", text: null },
  { id: "e4", ago: 56 * MIN, who: "nam", kind: "signin", title: "Nam used the Project board sign-in", item: "Project board", job: null, approval: "Allowed for Nam in the vault", status: "used", where: "Vault", undo: "Nothing to undo. Nam only read projects.", note: "The vault typed the password in. Nam never saw it. Used to find invoices more than 2 weeks overdue.", text: null },
  { id: "e5", ago: 3 * HOUR + 8 * MIN, who: "ton", kind: "msg", title: "Ton sent you the daily invoice summary", item: "Daily invoice summary", job: "daily-summary", approval: "You approved it", status: "sent", where: "This app", undo: "Not needed. It went only to you.", note: "6 invoices and ฿84,200 yesterday.", text: null },
  { id: "e6", ago: 3 * HOUR + 10 * MIN, who: "buddy", kind: "msg", title: "Manut sent you the morning brief", item: "Morning brief", job: null, approval: "A routine, no approval needed", status: "sent", where: "This app", undo: "Not needed. It went only to you.", note: "6 invoices and ฿84,200 yesterday. Five chats are waiting, and the stock photo licence runs out in 4 days.", text: null },
  { id: "e7", ago: 18 * HOUR, who: "pim", kind: "post", title: "Pim asked to post the spring launch teaser on Instagram", item: "Spring launch teaser post", job: "teaser-post", approval: "Waiting for you", status: "needs_you", where: "Instagram", undo: "Nothing is posted until you approve.", note: "", text: { body: "The spring portfolio is almost here. Join the list to see it first.", private: false } },
  { id: "e8", ago: 20 * HOUR, who: "nam", kind: "msg", title: "Nam replied to 5 clients about their projects", item: "Project-status replies", job: "order-status", approval: "Allowed alone under Small things alone", status: "sent", where: "Client portal chat", undo: "No. Sent messages can’t be taken back.", note: "Project-status questions only. Everything else waited for you.", text: { body: "Your project is on track. You can see the latest files in this chat.", private: true } },
  { id: "e9", ago: 21 * HOUR, who: OWNER, kind: "settings", title: "You set Nam to Small things alone", item: "Nam’s settings", job: null, approval: "Your own change", status: "changed", where: "Team, Nam", undo: "Yes. Pick another level on Nam’s page.", note: "Before: Asks every time.", text: null },
  { id: "e10", ago: 2 * DAY + 3 * HOUR, who: "pim", kind: "post", title: "Pim posted the new portfolio photo on Facebook", item: "Portfolio photo post", job: null, approval: "You approved it", status: "posted", where: "Facebook", undo: "Yes. You can delete the post.", note: "", text: { body: "Our new portfolio photos are up. See them on our website or send us a message.", private: false } },
  { id: "e11", ago: 3 * DAY + 4 * HOUR, who: "ton", kind: "money", title: "Ton closed yesterday’s invoices", item: "Yesterday’s invoices", job: null, approval: "A routine, no approval needed", status: "checked", where: "Books", undo: "Yes. Reopen the day in Books.", note: "6 invoices and ฿84,200. Nothing needs you.", text: null },
  { id: "e12", ago: 6 * DAY + 5 * HOUR, who: "buddy", kind: "msg", title: "Manut sent you the weekly report", item: "Weekly report", job: null, approval: "A routine, no approval needed", status: "sent", where: "This app and your email", undo: "Not needed. It went only to you.", note: "Invoiced ฿528,600, up 12% on the week before.", text: null },
  { id: "e13", ago: 11 * DAY + 6 * HOUR, who: OWNER, kind: "signin", title: "You added the Accounting portal sign-in to the vault", item: "Accounting portal", job: null, approval: "Your own change", status: "changed", where: "Vault", undo: "Yes. Remove it in Connections.", note: "Allowed for Nam only.", text: null },
  { id: "e14", ago: 19 * DAY + 7 * HOUR, who: OWNER, kind: "settings", title: "You set the AI budget limit to ฿300", item: "Budget and plan", job: null, approval: "Your own change", status: "changed", where: "Customize, budget and plan", undo: "Yes. Change the limit at any time.", note: "Before: ฿250.", text: null },
];

/** The routines the design canvas's Customize board lists, as `@manut/routine-rules` takes them: the runtime builds each with
 *  `createRoutine`, so a staged routine obeys the rules a routine the owner adds does (the books and the night replies ask
 *  first because the package says a send and a reply must). They are also the routines Pause everyone would hold: their runs
 *  are skipped while the team is paused, and History says so. All five start switched on. */
export const ROUTINE_SEED: readonly RoutineInput[] = [
  { id: "morning-brief", name: "Morning brief", action: "brief", trigger: { kind: "daily", at: "08:00" } },
  { id: "weekly-growth-brief", name: "Weekly growth brief", action: "brief", trigger: { kind: "weekly", weekdays: [1], at: "08:00" } },
  { id: "restock-alert", name: "Tell me when supplies run low and draft a reorder", action: "draft", trigger: { kind: "stockBelow", threshold: 5 } },
  { id: "monthly-books", name: "Send the books to FlowAccount", action: "send", trigger: { kind: "monthly", day: "last", at: "18:00" } },
  { id: "night-replies", name: "Answer order-status questions", action: "reply", trigger: { kind: "window", from: "21:00", to: "08:00" } },
];

/** A fact as it is staged: `ago` is the seconds before the runtime started. The runtime teaches them to the package one by
 *  one with `propose`, so a customer's fact waits for the owner because the package says it does, and the ids are the ones
 *  the package hands out (f1, f2, ...). The source is the package's own, so a document's date is in milliseconds here. */
export interface MemorySeed {
  text: string;
  source: FactSource;
  ago: number;
  /** The words of an earlier seed fact this one disagrees with: the two are held back together until the owner picks (item 237w). */
  against?: string;
  /** Where it came from changed after it was learned: it is held back until Still true or Correct (item 237w). */
  sourceChanged?: true;
}

/** What the design canvas's Customize board shows: four facts the team may use, each with where it came from, and one that a
 *  customer said and the owner has not confirmed. And the StatesSafety board's doubts (item 237w): two facts about the opening
 *  hours that disagree, and a fact whose project plan changed. None of the three is used until the owner settles it. */
export const MEMORY_SEED: readonly MemorySeed[] = [
  // Noon UTC, so that the day reads as 3 November in every time zone from -12 to +11.
  { text: "Rush work costs 25% more", source: { kind: "document", name: "rate card", date: Date.UTC(2026, 10, 3, 12) }, ago: 20 * DAY },
  { text: "Reply warmly and end with ค่ะ", source: { kind: "edits", count: 12 }, ago: 9 * DAY },
  { text: "Brand identity is the most asked for project", source: { kind: "orders", days: 90 }, ago: 3 * DAY },
  { text: "A logo project takes about 12 hours", source: { kind: "connection", name: "Google Sheets", detail: "time sheet" }, ago: 2 * DAY },
  { text: "Closed on Mondays", source: { kind: "customer", chat: "line-chat-3" }, ago: 5 * HOUR },
  // The doubts come after the five above, so those keep the ids (f1 to f5) the canvas and the tests name.
  { text: "A website takes about 3 weeks", source: { kind: "document", name: "project plan", date: Date.UTC(2026, 10, 5, 12) }, ago: 15 * DAY, sourceChanged: true },
  { text: "Open until 6 pm on weekdays", source: { kind: "document", name: "opening hours", date: Date.UTC(2026, 10, 10, 12) }, ago: 12 * DAY },
  { text: "Open until 8 pm on weekdays", source: { kind: "connection", name: "Google Calendar", detail: "studio calendar" }, ago: 1 * DAY, against: "Open until 6 pm on weekdays" },
];
