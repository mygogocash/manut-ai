import { ApiError, MAX_ROUTINES, ROUTINE_WORK, type Routine, type RoutineAction, type RoutineRun, type Team } from "../../api";
import { dayOffset, formatClock, formatDate } from "../../format";
import { jobReasonText } from "./drafts";
import { errorText } from "./errors";
import { countOf, isAuthError, listOf, memberName, memberRole, whenText } from "./helpers";

/// The Routines page: what Buddy's team does for one shop on its own schedule (docs/pilot-api.md, "Routines"), as the operator's routes
/// list it: the team's state, and each routine with whose job it is, when it runs, its next run in Bangkok time or why there is none,
/// whether it asks the owner first, the template it came from and how its last run ended. A routine only ever makes a draft for the
/// owner to read, so nothing on the page sends anything. An action that changes something asks first, in its row, and the question
/// names exactly what will happen; making a routine has a form of its own (`makeRoutineWords`). Sentences that hold a name or a time
/// are functions.
export const routinesWords = {
  nav: "Routines",
  title: "Routines",
  intro:
    "What Manut's team does for this workspace on its own schedule, with each routine's next run in Bangkok time. A routine only makes a draft for the owner to read: nothing it does is sent, posted or paid without the owner's yes.",
  shopLabel: "Workspace",
  refresh: "Refresh",
  tryAgain: "Try again",
  anotherKey: "Enter another key",
  loading: "Loading routines",
  noShops: "No workspaces yet.",
  /// The routes' own refusals, and the page's reading of them. The shop is not one of the pilot's: nothing is read or changed for it.
  notAShop: "This is not one of the pilot's workspaces, so it has no routines. It may have been deleted.",
  shopUnavailable: "The API could not read this workspace's record, so it cannot say whether it is a pilot workspace. Nothing was changed. Try again.",
  readUnavailable: "The API could not read this workspace's routines, so they are not shown. Try again.",
  changeUnavailable: "The API could not reach this workspace's routines, so nothing may have changed. Press Refresh to check, then try again.",
  routineGone: "That routine is already gone. The list was refreshed.",
  removing: "Removing",

  // The shop's team
  teamTitle: (shop: string) => `Team for ${shop}`,
  teamLoading: "Loading the workspace's team",
  teamOn: "Everyone is on.",
  /// Since when everyone has been paused, and what that stops. A time that is not one is left out.
  teamPaused: (since: string | null, now: number = Date.now()) => `Everyone is paused${since ? sinceText(since, now) : ""}.`,
  teamPausedEffect:
    "Nothing new starts for this workspace: no routine runs, and a job an operator starts, or the owner's ask for a month of the books, is refused.",
  /// Which members are on. A shop made from a template may have fewer than all three, and a routine that is one member's job does not
  /// run while that member is off.
  membersOn: (members: readonly string[]) => {
    const off = (["nam", "pim", "ton"] as const).filter((member) => !members.includes(member));
    const names = (list: readonly string[]) => listOf(list.map(memberName));
    const on = members.length === 0 ? "Nobody is on." : `${names(members)} ${members.length === 1 ? "is" : "are"} on.`;
    if (off.length === 0) return on;
    return `${on} ${names(off)} ${off.length === 1 ? "is" : "are"} off, because the workspace's template turned on fewer members, so a routine that is their job does not run.`;
  },
  pauseTeamButton: "Pause everyone",
  pauseTeamLabel: (shop: string) => `Pause everyone for ${shop}`,
  resumeTeamButton: "Resume",
  resumeTeamLabel: (shop: string) => `Resume the team for ${shop}`,

  // Pausing and resuming the team
  pauseTeamTitle: (shop: string) => `Pause everyone for ${shop}?`,
  pauseTeamEffect:
    "Nothing new starts for this workspace while everyone is paused: no routine runs, and a job an operator starts, or the owner's ask for a month of the books, is refused. A job already started is not stopped.",
  pauseTeamNote: "Each routine keeps its own setting, so Resume puts everything back as it was. A run that would have started is written down as skipped.",
  pauseTeamYes: "Pause everyone",
  pauseTeamNo: "Keep everyone on",
  pausing: "Pausing",
  teamPausedDone: (shop: string) => `Paused everyone for ${shop}. Nothing new starts until the team is resumed.`,
  resumeTeamTitle: (shop: string) => `Resume the team for ${shop}?`,
  resumeTeamEffect:
    "Routines that are on run again from their next time, and a job can be started again. A run that was skipped while everyone was paused is not made up.",
  resumeTeamNote: "A routine that is paused itself stays paused.",
  resumeTeamYes: "Resume everyone",
  resumeTeamNo: "Keep everyone paused",
  resuming: "Resuming",
  teamResumedDone: (shop: string) => `Resumed the team for ${shop}. Routines that are on run again from their next time.`,

  // The shop's routines
  routinesTitle: (shop: string) => `Routines for ${shop}`,
  routinesLabel: (shop: string) => `${shop}'s routines`,
  routinesCount: (total: number, paused: number) => `${countOf(total, "routine", "routines")}${paused > 0 ? `, ${paused} paused` : ""}`,
  routinesLoading: "Loading the workspace's routines",
  routinesEmpty:
    "No routines yet. A workspace made from a template starts with the template's routines, each paused. Make one with the form below.",
  /// Whose job each run is. Not "done by", which beside a Failed tag reads as if the job had been done.
  jobOf: (member: string) => `${memberName(member)}'s job.`,
  /// The trigger in the API's own words. A routine that runs in another zone than the shop's says which, since its times are that zone's.
  when: (routine: Pick<Routine, "when" | "timeZone">) => {
    const words = routine.when || "Its timing could not be read.";
    return routine.timeZone === "Asia/Bangkok" ? words : `${words} (${routine.timeZone})`;
  },
  /// Whether it asks the owner first, which the API forces for a reply, a send, a payment and a deletion.
  asksFirst: (asks: boolean) => (asks ? "Asks the owner first." : "Does not ask first: it only makes a draft for the owner to read."),
  /// The template it came from, by name when the console knows it, and as the API sent it when not.
  fromTemplate: (name: string) => `Made from the ${name} template.`,
  neverRan: "Has not run yet.",
  /// When the run was meant for, which is never when its alarm came.
  lastRun: (instant: string, now: number = Date.now()) =>
    Number.isNaN(Date.parse(instant)) ? "Last run." : `Last run was meant for ${meantFor(instant, now)}.`,
  pauseButton: "Pause",
  resumeButton: "Resume",
  removeButton: "Remove",
  pauseLabel: (name: string) => `Pause the routine ${name}`,
  resumeLabel: (name: string) => `Resume the routine ${name}`,
  removeLabel: (name: string) => `Remove the routine ${name}`,

  // Pausing a routine
  pauseTitle: (name: string) => `Pause ${name}?`,
  pauseEffect: (routine: Pick<Routine, "name" | "waitsFor">) =>
    `${routine.name} stops running at once, and nothing else about it changes.${routine.waitsFor ? "" : " Each time it would have run, a skipped run is written down, saying the routine was paused."}`,
  pauseYes: (name: string) => `Pause ${name}`,
  pauseNo: "Keep it on",
  paused: (name: string) => `Paused ${name}. It will not run until it is resumed.`,

  // Resuming a routine
  resumeTitle: (name: string) => `Turn ${name} back on?`,
  /// What resuming does, and what will still keep it from running, said before anything is sent.
  resumeEffect: (routine: Pick<Routine, "name" | "member" | "waitsFor">, team: Team) => {
    const still = noNextReasons({ paused: false, member: routine.member, ...(routine.waitsFor ? { waitsFor: routine.waitsFor } : {}) }, team);
    return `${routine.name} runs again from its next time, which is worked out from now. A run it skipped while it was paused is not made up.${still.length > 0 ? ` It will still not run: ${listOf(still)}.` : ""}`;
  },
  resumeNote: "Each run still reads the switches and the owner's consent first.",
  resumeYes: (name: string) => `Resume ${name}`,
  resumeNo: "Keep it paused",
  /// What the API answered: the routine's next run, worked out from now, or why it has none.
  resumed: (routine: Routine, team: Team, now: number = Date.now()) =>
    `Resumed ${routine.name}. ${nextRunText(routine, team, now)}`,

  // Removing a routine
  removeTitle: (name: string) => `Remove ${name}?`,
  removeEffect: (name: string) => `${name}, its runs and its clock go at once, and it will not run again. The audit log keeps how each of its runs ended.`,
  removeNote: "This cannot be undone. To have it again, make it again with the form below.",
  removeYes: (name: string) => `Remove ${name}`,
  removeNo: "Keep it",
  removed: (name: string) => `Removed ${name}. Its runs and its clock are gone.`,
} as const;

/// "since 10:00 today" or "since 22 November at 10:00": since when the team has been paused.
function sinceText(iso: string, now: number): string {
  if (Number.isNaN(Date.parse(iso))) return "";
  return dayOffset(iso, now) === 0 ? ` since ${formatClock(iso)} today` : ` since ${formatDate(iso)} at ${formatClock(iso)}`;
}

/// "10:00 today" or "23 November at 10:00": the instant a run was meant for.
function meantFor(iso: string, now: number): string {
  return dayOffset(iso, now) === 0 ? `${formatClock(iso)} today` : `${formatDate(iso)} at ${formatClock(iso)}`;
}

/// Why a routine has no next run, in the order the API decides it (`routineView` in apps/api/src/routine-setup.ts): it is paused,
/// everyone is paused, its member is not on the team, or it waits on a stock feed, which Manut AI does not have yet. All that apply
/// are said, since mending one leaves the others.
export function noNextReasons(routine: Pick<Routine, "paused" | "member" | "waitsFor">, team: Team): string[] {
  const reasons: string[] = [];
  if (routine.paused) reasons.push("this routine is paused");
  if (team.paused) reasons.push("everyone is paused");
  if (!team.members.includes(routine.member)) reasons.push(`${memberName(routine.member)} is not on this workspace's team`);
  if (routine.waitsFor === "stock_feed") reasons.push("it waits for a stock feed, which Manut AI does not have yet");
  return reasons;
}

/// When a routine runs next, in Bangkok time, or why it does not: "Next run at 08:00." "No next run: this routine is paused." A
/// routine with no next run and no reason the API gives is said so, never left blank.
export function nextRunText(routine: Pick<Routine, "next" | "paused" | "member" | "waitsFor">, team: Team, now: number = Date.now()): string {
  if (routine.next !== null && !Number.isNaN(Date.parse(routine.next))) return `Next run ${whenText(routine.next, now)}.`;
  const reasons = noNextReasons(routine, team);
  return reasons.length > 0 ? `No next run: ${listOf(reasons)}.` : "No next run is set.";
}

/// Whether a routine is on, as a tag.
export function routineTag(paused: boolean): { label: string; className: string } {
  return paused ? { label: "Paused", className: "tag warn" } : { label: "On", className: "tag ok" };
}

/// Whether the team is on, as a tag.
export function teamTag(paused: boolean): { label: string; className: string } {
  return paused ? { label: "Paused", className: "tag warn" } : { label: "On", className: "tag ok" };
}

/// How a run ended, as a tag. A status a newer API sends is shown as it is.
export function runTag(status: string): { label: string; className: string } {
  switch (status) {
    case "done":
      return { label: "Done", className: "tag ok" };
    case "failed":
      return { label: "Failed", className: "tag err" };
    case "skipped":
      return { label: "Skipped", className: "tag" };
    case "missed":
      return { label: "Missed", className: "tag warn" };
    case "running":
      return { label: "Running", className: "tag run" };
    default:
      return { label: status, className: "tag" };
  }
}

/// The words for the codes only a routine's run says: what the runner could not read, and the job's refusals. Every other code is the
/// audit log's or the Drafts page's, which say why a run was held (`routine_paused`, `team_paused`, `member_off`, `not_counted_in`),
/// refused by a switch or by consent (`routines_off`, `cloud_off`, `consent_required`), had nothing to do (`nothing_to_answer`) or
/// failed. A code none of them knows is shown as it is.
const RUN_REASONS: Readonly<Record<string, string>> = {
  messages_unavailable: "The workspace's customer messages could not be read.",
  message_unavailable: "The customer message could not be read.",
  message_not_found: "The customer message was not found.",
  shop_unavailable: "The workspace's record could not be read.",
  shop_not_found: "The workspace was not found.",
  failed: "The job failed without a reason it could name.",
};

/// Why a run ended as it did, in plain words.
export function routineReasonText(reason: string): string {
  return Object.hasOwn(RUN_REASONS, reason) ? RUN_REASONS[reason]! : jobReasonText(reason);
}

/// What happened to a routine's latest run, said after its tag. A run says how it ended and, when it carries one, why: a skipped run is
/// never left without its reason, and a missed one, which never has one, says what makes a run missed.
export function runText(run: Pick<RoutineRun, "status" | "reason">): string {
  if (typeof run.reason === "string" && run.reason !== "") return routineReasonText(run.reason);
  switch (run.status) {
    case "done":
      return "It made a draft for the owner to read, on the Drafts page.";
    case "missed":
      return "Its alarm came more than 15 minutes late, so it was not run.";
    case "running":
      return "It started and has not said how it ended.";
    case "failed":
      return routineReasonText("unknown");
    case "skipped":
      return "It was not run.";
    default:
      return "";
  }
}

/// The routine that was changed was removed by someone else: the list this page shows is out of date, and is read again.
export const ROUTINES_MOVED_ON: ReadonlySet<string> = new Set(["not_found"]);

/// What went wrong with reading or changing a shop's routines, in the page's words, and the console's usual words for the rest. A 503
/// `routines_unavailable` on a change does not say whether it was made, so the words say so; `shop_unavailable` is raised before
/// anything is written, so they say nothing was changed. A refusal that says the list moved on is followed by the page reading it again.
export function routinesErrorText(error: unknown, what: "read" | "change"): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    switch (error.code) {
      case "routines_unavailable":
        return what === "read" ? routinesWords.readUnavailable : routinesWords.changeUnavailable;
      case "shop_unavailable":
        return routinesWords.shopUnavailable;
      case "shop_not_found":
        return routinesWords.notAShop;
      case "not_found":
        return routinesWords.routineGone;
    }
  }
  return errorText(error);
}

/// What each kind of routine is, in the words the form offers it in, and one line under it that says what it is for and whether it always
/// asks the owner first (`mustAskFirst` in `@manut/routine-rules`: a reply, a send, a payment and a deletion do, and a brief and a draft,
/// which only the owner sees, may be made to ask).
const ROUTINE_ACTIONS: Readonly<Record<RoutineAction, { label: string; help: string }>> = {
  brief: { label: "Brief the owner", help: "A summary for the owner to read. It only reaches the owner, so asking first is your choice." },
  draft: { label: "Draft something", help: "Something written for the owner to read. It only reaches the owner, so asking first is your choice." },
  reply: { label: "Reply to a customer", help: "An answer to a customer's message. It always asks the owner first." },
  send: { label: "Send something out", help: "A post or a message that goes out. It always asks the owner first." },
  pay: { label: "Pay something", help: "A payment. It always asks the owner first." },
  delete: { label: "Delete something", help: "A deletion. It always asks the owner first." },
};

/// What a kind of routine is called in the form, or the code as it is for one this console does not know.
export function routineActionText(action: string): string {
  return Object.hasOwn(ROUTINE_ACTIONS, action) ? ROUTINE_ACTIONS[action as RoutineAction].label : action;
}

/// The Make a routine form on the Routines page (MakeRoutineForm.tsx; docs/pilot-api.md, "Routines"): the routine's name, whose job it
/// is, what it does, when it runs, in which zone, and whether it asks the owner first. Before anything is sent the form says the routine
/// back in the API's own words (`describeTrigger`, and its next run from `nextRun`) in a question, as the page's other changes do. A
/// refusal is said beside the field it is about; the codes with no field of their own are said above the form. Sentences that hold a
/// name, a shop or a time are functions.
export const makeRoutineWords = {
  title: (shop: string) => `Make a routine for ${shop}`,
  intro:
    "A routine does its work on its own schedule. Each run only makes a draft for the owner to read: nothing it does is sent, posted or paid without the owner's yes. A new routine starts switched on.",

  nameLabel: "Name",
  nameHelp: "What the owner sees it called, from 1 to 80 characters.",

  memberLegend: "Whose job is it?",
  memberHelp:
    "Each member does only some kinds of work: Nam replies to customers, Pim drafts and sends posts, and Ton briefs the owner, drafts, sends, pays and deletes.",
  /// A member as the form offers them: their name and their part.
  member: (member: string) => {
    const role = memberRole(member);
    return role ? `${memberName(member)}, ${role}` : memberName(member);
  },

  actionLabel: "What it does",
  /// The line under the chosen kind of work.
  actionHelp: (action: string) => (Object.hasOwn(ROUTINE_ACTIONS, action) ? ROUTINE_ACTIONS[action as RoutineAction].help : ""),
  action: routineActionText,

  kindLabel: "When it runs",
  kinds: {
    daily: "Every day at a time",
    weekly: "On chosen weekdays at a time",
    monthly: "On a day of the month at a time",
    window: "In a window of the day",
    stockBelow: "When stock drops under a number",
  },
  atLabel: "Time of day",
  timeHelp: "On a 24-hour clock, like 08:00 or 21:30, in the time zone below.",
  weekdaysLegend: "On these days",
  weekdaysHelp: "Choose at least one.",
  /// Indexed by routine-rules' own number for the day, which counts Sunday as 0.
  weekdayNames: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  dayLabel: "Day of the month",
  dayNone: "Choose a day",
  dayLast: "The last day of the month",
  dayHelp: "Days after the 28th are left out because not every month has them: choose the last day for those.",
  fromLabel: "From",
  toLabel: "To",
  windowHelp: "A window runs once a day, at its start. It may cross midnight, like 21:00 to 08:00. Times are on a 24-hour clock, in the time zone below.",
  thresholdLabel: "Stock drops under",
  thresholdHelp: "A whole number from 1 up. Stock levels are not connected yet, so this routine waits until they are.",

  zoneLabel: "Time zone",
  zoneHelp: "Every time above is in this zone. Asia/Bangkok, unless the workspace runs on another.",

  asksLabel: "Ask the owner first",
  /// Under the box, for work the owner may or may not want to be asked about, and for work that is always asked about.
  asksOptional: "A brief or a draft only reaches the owner, so asking first is your choice.",
  asksLocked: "Always on for a reply, a send, a payment and a deletion, so it cannot be turned off.",

  submit: "Make routine",

  // The question, before anything is sent: the routine in the API's own words.
  questionTitle: (name: string, shop: string) => `Make ${name} for ${shop}?`,
  does: (action: string) => `What it does: ${routineActionText(action)}.`,
  startsOn:
    "It starts switched on. Each run still reads the switches and the owner's consent first, and only makes a draft for the owner to read.",
  /// A stock routine has no clock: it waits for stock levels, which Manut AI cannot read yet (the API's `waitsFor: "stock_feed"`).
  stockWaits: "It waits until stock levels are connected: Manut AI has no stock feed yet, so it does not run before then.",
  yes: (name: string) => `Make ${name}`,
  no: "Keep editing",
  making: "Making",
  /// What the API answered, in the list's own words: when it runs and its next run, or why it has none.
  made: (routine: Routine, team: Team, now: number = Date.now()) =>
    `Made ${routine.name}. ${routinesWords.when(routine)}. ${nextRunText(routine, team, now)}`,

  // What was refused, in words
  /// A refusal of the shop's own limit has no field.
  full: (shop: string) => `${shop} already has ${MAX_ROUTINES} routines, which is the most a workspace may have. Remove one, then make this one. What you typed is kept.`,
  /// The API could not say whether the routine was written, so making it again could make it twice.
  unsure: "The API could not reach this workspace's routines, so this routine may or may not have been made. Press Refresh and look at the list before making it again.",
  noAnswer: "Could not reach the API. This routine may or may not have been made: press Refresh and look at the list before making it again.",
  clockUnavailable: "The API could not set this routine's clock, so nothing was made. What you typed is kept. Try again.",
} as const;

/// Why a field was refused, in words, beside that field. Every code the API says of one field is here (`RoutineRefusal` in
/// `@manut/routine-rules` and `BuildRefusal` in apps/api/src/routine-setup.ts; a test reads both); `invalid_id` is the one it cannot say,
/// since the API gives a routine its own id. `wrong_member` names who it is about, and what that member does.
export const MAKE_REFUSALS: Readonly<Record<string, (about: { member: string; action: string }) => string>> = {
  invalid_name: () => "A name takes 1 to 80 characters, not counting spaces at either end.",
  invalid_action: () => "Choose what it does from the list.",
  invalid_time_zone: () => "That is not a time zone the API knows. Write one like Asia/Bangkok or Asia/Tokyo.",
  invalid_trigger: () => "Choose when it runs.",
  invalid_time: () => "Write the time as two digits, a colon and two digits on a 24-hour clock, like 08:00 or 21:30.",
  invalid_weekdays: () => "Choose at least one day of the week.",
  invalid_day: () => "Choose a day from the 1st to the 28th, or the last day of the month.",
  invalid_window: () => "A window must start and end at different times. It may cross midnight, like 21:00 to 08:00.",
  invalid_threshold: () => "Write a whole number from 1 up, like 5.",
  must_ask_first: () => "A reply, a send, a payment and a deletion always ask the owner first, so this cannot be turned off.",
  unknown_member: () => "Choose Nam, Pim or Ton.",
  wrong_member: ({ member }) => {
    const work = Object.hasOwn(ROUTINE_WORK, member) ? ROUTINE_WORK[member as keyof typeof ROUTINE_WORK].map((action) => routineActionText(action)) : [];
    return `${memberName(member)} does not do that kind of work.${work.length > 0 ? ` ${memberName(member)} can: ${listOf(work.map((label) => label.toLowerCase()))}.` : ""}`;
  },
};

/// When a new routine next runs, said before it is made, as the list will say it. A stock routine says it waits until stock levels are
/// connected, and still says what else would keep it from running; any other is the page's own words for a next run, which is worked
/// out from the team as the API works it (`routineView` in apps/api/src/routine-setup.ts): none while everyone is paused or its member is
/// not on the team.
export function makeNextText(routine: Pick<Routine, "next" | "member" | "waitsFor">, team: Team, now: number = Date.now()): string {
  if (routine.waitsFor !== "stock_feed") return nextRunText({ next: routine.next, paused: false, member: routine.member }, team, now);
  const others = noNextReasons({ paused: false, member: routine.member }, team);
  return `${makeRoutineWords.stockWaits}${others.length > 0 ? ` It will also not run: ${listOf(others)}.` : ""}`;
}

/// What went wrong with making a routine that no field is to blame for, in words: the shop's limit, an answer the API did not give (so
/// the routine may or may not exist), a clock it could not set (so it does not), and the page's usual words for the rest. A refusal of
/// one field is said beside it (`MAKE_REFUSALS`), and never here.
export function makeErrorText(error: unknown, shop: string): string {
  if (error instanceof ApiError && !isAuthError(error)) {
    if (error.status === 0) return makeRoutineWords.noAnswer;
    switch (error.code) {
      case "full":
        return makeRoutineWords.full(shop);
      case "routines_unavailable":
        return makeRoutineWords.unsure;
      case "clock_unavailable":
        return makeRoutineWords.clockUnavailable;
    }
  }
  return routinesErrorText(error, "change");
}
