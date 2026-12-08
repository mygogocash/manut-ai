// Adding a member (item 327; the redesign's team flow, "Add a member"): the dialog's rules, apart from drawing it, so each is
// tested on its own. Which roles are on offer and why Add cannot be pressed, the name a member may have, what each power says
// and which answers it can take, and which steps the dialog has for a role.
//
// What the runtime lets this dialog do is narrower than what the flow draws, and the dialog draws the rest unavailable, with
// its reason, rather than leave it out or pretend: the connected runtime adds a member from a ready template, by the template's
// own name (`team.add`), and keeps no choice of powers, since what a member may do is the one roster in @manut/member-grants.
import { mayChoose, powersOf, standingAnswer, type Capability, type PowerAnswer } from "@manut/member-grants";
import { t, type Key } from "../i18n";
import { MEMBER_TEMPLATES, type TeamState } from "../runtime/mission";
import { AddRaced, AddSuperseded, AddUnsure } from "../state/teamAdd";
import { nameKey } from "./teamTiles";

/** The most characters a member's name has ("Names are 1 to 20 characters, Thai or Latin; emoji are dropped"). */
export const MAX_MEMBER_NAME = 20;

/** What may stand in a name: letters of any script (Thai and Latin included) with their marks (a Thai vowel or tone mark is one),
 *  digits, a space, and an apostrophe, a full stop and a hyphen. Emoji and other symbols are dropped. */
const NAME_CHARS = /[\p{L}\p{M}\p{N} '.-]/u;
/** The marks that make a symbol an emoji (variation selectors, the keycap and the other combining marks for symbols): they are
 *  `\p{M}`, so they would stay behind as a stray mark when the emoji itself is dropped. */
const SYMBOL_MARKS = /[︀-️⃐-⃿]/u;
/** A keycap emoji whole: a digit, # or * with the keycap mark after it (and a variation selector between, as it is usually sent). The digit
 *  alone is a name's character, so the sequence goes as one, before the characters are looked at one by one: dropping only its marks left
 *  the digit behind, so "1️⃣" became "1" (CodeRabbit, 5 Dec 2026). */
const KEYCAP = /[0-9#*]\u{FE0F}?\u{20E3}/gu;

/** A name as it is typed: what cannot be in a name is dropped as it is typed, and runs of spaces are squeezed, but a space at the
 *  end stays, since the next letter is on its way. It is never cut: a name that is too long is said to be (`nameProblem`). */
export function typedName(raw: string): string {
  const kept = Array.from(raw.normalize("NFC").replace(KEYCAP, ""))
    .filter((ch) => NAME_CHARS.test(ch) && !SYMBOL_MARKS.test(ch))
    .join("");
  return kept.replace(/ {2,}/g, " ").replace(/^ /, "");
}

/** The name the member goes by: what was typed, trimmed. */
export const finalName = (raw: string): string => typedName(raw).trim();

/** The characters of a name as a person counts them: a Thai letter with its tone mark is two, an emoji (dropped before this) none. */
export const nameLength = (name: string): number => Array.from(name).length;

/** What is wrong with a name, if anything: nothing typed, more than 20 characters, or the name of a member the team already has, compared
 *  by the one key the tiles use (teamTiles.ts `nameKey`: no case, one normal form), so "mali" is "Mali", a member the runtime lists as
 *  "Cafe" with a combining acute is the typed "Café", and "οσ" is "ΟΣ" (CodeRabbit, 5 Dec 2026). */
export function nameProblem(name: string, onTeam: readonly string[]): "empty" | "long" | "taken" | null {
  const clean = finalName(name);
  if (!clean) return "empty";
  if (nameLength(clean) > MAX_MEMBER_NAME) return "long";
  const key = nameKey(clean);
  return onTeam.some((n) => nameKey(n) === key) ? "taken" : null;
}

/** Names on the team belonging to members other than the one being retried: drops at most one occurrence matching `ownName`
 *  (by `nameKey`) so an uncertain retry of a member that already joined can keep its own name while still rejecting a name
 *  held by another member. */
export function otherMemberNames(onTeam: readonly string[], ownName: string | null | undefined): string[] {
  if (!ownName) return [...onTeam];
  const key = nameKey(ownName);
  let dropped = false;
  return onTeam.filter((n) => {
    if (!dropped && nameKey(n) === key) {
      dropped = true;
      return false;
    }
    return true;
  });
}

/** One power as the dialog's second step shows it: what it is in words, what the member does with it today (`standing`), and
 *  which answers the rules would allow, since a write can never be Allowed. */
export interface PowerRow {
  id: string;
  label: string;
  standing: Exclude<PowerAnswer, "never">;
  /** the answers a person could give, in the order the flow shows them: Allowed, Asks first, Never */
  choices: { answer: PowerAnswer; may: boolean }[];
}

const CAPABILITY_WORDS: Readonly<Record<string, Key>> = {
  read_orders: "addm.cap.read_orders",
  order_status: "addm.cap.order_status",
  reply_customers: "addm.cap.reply_customers",
  place_orders: "addm.cap.place_orders",
  change_orders: "addm.cap.change_orders",
  draft_posts: "addm.cap.draft_posts",
  publish_posts: "addm.cap.publish_posts",
  read_payments: "addm.cap.read_payments",
  check_slips: "addm.cap.check_slips",
  draft_books: "addm.cap.draft_books",
  confirm_payment: "addm.cap.confirm_payment",
  send_books: "addm.cap.send_books",
  ask_refund: "addm.cap.ask_refund",
  append_books: "addm.cap.append_books",
  // the lead's and Kit's powers, so a member's own page (item 237l) does not say "nothing is listed" for them
  route_work: "addm.cap.route_work",
  run_command: "addm.cap.run_command",
};

const ANSWERS: readonly PowerAnswer[] = ["allowed", "ask", "never"];

/** The powers of a role, from the roster the rules read (`@manut/member-grants`), each in words. A capability the dictionary has
 *  no words for is left out, never shown by its id. */
export function powerRows(member: string): PowerRow[] {
  return powersOf(member).flatMap((c: Capability) => {
    const word = CAPABILITY_WORDS[c.id];
    return word ? [{ id: c.id, label: t(word), standing: standingAnswer(c), choices: ANSWERS.map((answer) => ({ answer, may: mayChoose(c, answer) })) }] : [];
  });
}

/** Whether a role's jobs run through a sign-in (a shop's site, a bank feed): the third step asks about it. */
export function needsSignIn(member: string): boolean {
  return powersOf(member).some((c) => c.needsConnection);
}

/** Whether a member on the team still needs a sign-in connected ("other" when vault sign-ins were read and none is
 *  working for this member, or when sign-ins are unknown and the member was added with Later: "line" for Nam, "other" for others). */
export function memberNeedsSignIn(
  member: string,
  signIns: readonly { members: readonly string[]; state: "working" | "broken" }[] | null,
  laterAdded: ReadonlySet<string>,
): "line" | "other" | null {
  if (!needsSignIn(member)) return null;
  if (signIns !== null) {
    const covered = signIns.some((s) => s.state === "working" && s.members.includes(member));
    // connections.list reads only /v1/vault/sign-ins (website credentials), never LINE provider readiness,
    // so an empty or uncovered vault returns the generic "other" ("Needs a sign-in") prompt rather than "Needs LINE".
    return covered ? null : "other";
  }
  if (!laterAdded.has(member)) return null;
  return member === "nam" ? "line" : "other";
}

/** A ready role on offer: the template's own name, and what the member does in the onboarding's words. */
export interface AddRole {
  name: string;
  displayName: string;
  role: string;
}

/** What the dialog is offered by the page: the ready roles, why Add cannot be pressed, and what the dialog needs to check a name. */
export interface AddMemberOffer {
  /** the ready roles not on the team yet, in the order the runtime lists them */
  roles: AddRole[];
  /** why Add cannot be pressed now, in words, or null when it can */
  why: string | null;
  /** the roles could not be read, so the dialog offers none and says so (the flow's Empty: "Start from scratch is offered alone") */
  failed: boolean;
  /** the names of the members on the team, for "You already have a Mali" */
  names: string[];
  /** the runtime can rename a member, so the name is the person's to choose; otherwise a member keeps its template's name */
  renames: boolean;
  /** the workspace's member limit, when the runtime enforces one */
  limit?: number;
  /** true when the team has reached `limit` and no more members can be added */
  atLimit?: boolean;
}

/** The offer for the team as it stands. The runtime lets the owner choose the team only where its state lists templates
 *  (`TeamState.templates`): Practice's fixed team lists none, which the page says in words; and adding reaches the runtime, so it
 *  waits for a connection. A team state that has not been read cannot offer roles: the dialog says they did not load. When the
 *  runtime reports a member limit and the team is already at it, Add says so proactively before the owner fills out the dialog. */
export function addMemberOffer(i: {
  templates: readonly string[] | undefined;
  unread: boolean;
  online: boolean;
  names: string[];
  renames: boolean;
  memberCount?: number;
  memberLimit?: number;
}): AddMemberOffer {
  const roles = (i.templates ?? []).flatMap((name) => {
    const known = MEMBER_TEMPLATES[name];
    return known ? [{ name, displayName: known.name, role: t(known.role) }] : [];
  });
  const atLimit = i.memberLimit !== undefined && i.memberCount !== undefined && i.memberCount >= i.memberLimit;
  const why = !i.online
    ? t("team.why.offline")
    : !i.unread && i.templates === undefined
      ? t("team.why.fixed")
      : !i.unread && atLimit
        ? t("team.why.limit", { max: i.memberLimit! })
        : null;
  return {
    roles,
    why,
    failed: i.unread,
    names: i.names,
    renames: i.renames,
    ...(i.memberLimit !== undefined ? { limit: i.memberLimit, atLimit } : {}),
  };
}

/** One idempotency id for an Add attempt, matching the API's `ADD_ID` format (8 to 64 URL-safe characters). Reused across
 *  retries of the same role attempt so a lost-reply retry is recognised as the same request, never a race with another device. */
export function makeAddId(): string {
  const uuid = typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : null;
  if (uuid) return uuid;
  return `add-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The role the dialog is on, and whether it is still offered. The dialog keeps the role the person picked, so its steps go on drawing it
 *  when the team is read again while the dialog is open; the offer's own copy is preferred while it is there, as it is the newer read. A
 *  role the offer no longer lists has most likely joined the team (another device added it, or an add whose reply was lost went through),
 *  so the dialog says so and holds Add, which the runtime would refuse, instead of losing the step's body and leaving buttons that do
 *  nothing (CodeRabbit, 5 Dec 2026). */
export function heldRole(picked: AddRole | null, roles: readonly AddRole[]): { role: AddRole | null; gone: boolean } {
  if (!picked) return { role: null, gone: false };
  const offered = roles.find((r) => r.name === picked.name);
  return offered ? { role: offered, gone: false } : { role: picked, gone: true };
}

/** The dialog's steps for a role: pick a role, name it and see what it may do, and, for a role that works through a sign-in,
 *  connect it or leave that for later. */
export type AddStep = "role" | "name" | "connect";

/** The steps a dialog goes through, in order, for the role chosen. Before one is chosen the count is the longest there is, which
 *  is every ready role's today, so "Step 1 of 3" does not become "Step 2 of 3" as the person picks. */
export function stepsFor(role: string | null): AddStep[] {
  return role === null || needsSignIn(role) ? ["role", "name", "connect"] : ["role", "name"];
}

/** Where the focus starts at a step: the first role, the name field (where the runtime renames members), the primary button (where the
 *  name is the runtime's and there is no field), or the sign-in step's Connect. `useDialogFocus` moves the focus only when it is given
 *  another target than before, and the button that was pressed goes with its step, so two steps that start on the same target leave the
 *  focus on the page body when the person moves from one to the other: that is the one rule here, and every `renames` keeps it
 *  (CodeRabbit, 5 Dec 2026). */
export type FocusStart = "role" | "name" | "next" | "connect";
export function focusStart(step: AddStep, renames: boolean): FocusStart {
  if (step === "role") return "role";
  if (step === "connect") return "connect";
  return renames ? "name" : "next";
}

/** What the primary button does at a step, which is how the dialog moves on: Add on the last step the role has, and on the one
 *  before a sign-in step, a step on. A role that needs no sign-in adds at the name step. Picking a role adds nothing, whatever
 *  the steps are: the role step has no primary button, and a role that is not chosen yet has no steps after it. */
export function addsAt(role: string | null, step: AddStep): boolean {
  const steps = stepsFor(role);
  return step !== "role" && step === steps[steps.length - 1];
}

/** Adds the member from its template and, where the runtime renames members and the person chose another name, renames it once it
 *  is on the team. A refused rename leaves the member on the team under its own name, which the toast then shows: the dialog never
 *  says a name the runtime did not take, and never undoes an add that worked because a rename did not. A refused add throws, with
 *  nothing created, and the dialog keeps what the person chose.
 *
 *  `onTeam` hears the team the moment the add answers, before the rename is awaited: the team as the runtime has it is an answer of
 *  the add, not of the rename, and a Pause or Resume that answers while the rename waits is newer than it, so applying it after the
 *  rename would put the older state back (CodeRabbit, 5 Dec 2026). */
export async function addTeamMember(i: {
  member: Pick<AddRole, "name" | "displayName">;
  typed: string;
  renames: boolean;
  addId?: string;
  add: (template: string, addId?: string) => Promise<TeamState>;
  rename: (template: string, name: string) => Promise<unknown>;
  onTeam?: (team: TeamState) => void;
}): Promise<{ team: TeamState; displayName: string }> {
  const team = await (i.addId !== undefined ? i.add(i.member.name, i.addId) : i.add(i.member.name));
  i.onTeam?.(team);
  const wanted = finalName(i.typed);
  if (i.renames && wanted !== i.member.displayName) {
    try {
      await i.rename(i.member.name, wanted);
      return { team, displayName: wanted };
    } catch {
      /* it stays under its own name */
    }
  }
  return { team, displayName: i.member.displayName };
}

/** What the dialog does once the member is on the team: open Customize for its sign-in (the person pressed Connect), or leave the sign-in for
 *  later with the words that say so. Customize is the shop's that is shown, so it is opened only while that is still the shop the member was
 *  added in, with no switch on its way: after a press of the switcher it would open the other shop's sign-ins, so the sign-in is left for
 *  later instead (CodeRabbit, 5 Dec 2026). */
export function afterAdd(i: {
  connect: boolean;
  /** the role works through a sign-in (`needsSignIn`) */
  signIn: boolean;
  /** the shop shown when the add was pressed */
  addedIn: string | null;
  /** the shops as they are once the add has answered */
  shops: { current: string | null; switching: string | null };
}): { customize: boolean; later: boolean } {
  const customize = i.connect && i.shops.current === i.addedIn && i.shops.switching === null;
  return { customize, later: i.signIn && !customize };
}

/** What the dialog says of an add that did not go through: that our lost-reply add was later removed (`AddSuperseded`),
 *  that another device already added the member (`AddRaced`), that it is not known because the reply was lost and the team
 *  could not be read (`AddUnsure`), or that nothing was created. */
export const addFailureText = (error: unknown, name: string): string =>
  error instanceof AddSuperseded
    ? t("addm.superseded", { name })
    : error instanceof AddRaced
      ? t("addm.raced", { name })
      : error instanceof AddUnsure
        ? t("addm.unsure", { name })
        : t("addm.failed", { name });

/** Where a removal's Undo stands on the toast shelf: one place for each member of each shop. A removal of the same member in the same shop
 *  takes the place of the one before, and the member's return, by an add, takes it away, so no Undo is left standing for a removal that is
 *  not the last word on that member. A press on such a one would add the member again over what the owner did since: a removal that was
 *  approved after it, which the owner never asked to undo (CodeRabbit, 5 Dec 2026). */
export const undoKey = (shop: string | null, member: string): string => JSON.stringify(["undo", shop, member]);

/** What Undo for a removal found: the member is back on the team; it was not tried, as the shop shown is not the one that removed it
 *  (`elsewhere`) or a switch of shops is on its way (`switching`, refused before anything went out, so the same Undo can be pressed again in a
 *  moment); it is not known whether the member is back (`unsure`: the add's reply was lost and the team could not be read to say); or the
 *  runtime refused. */
export type UndoResult = { kind: "restored"; team: TeamState } | { kind: "elsewhere" } | { kind: "switching" } | { kind: "unsure" } | { kind: "failed" };

/** Undo for a removal: the member added again from its own template, and only in the shop that removed it. The removal's toast
 *  outlives the page and the switcher, and the runtime's `team.add` names no shop (it adds to the one it shows), so pressed after a
 *  switch to another of the owner's shops it would put the member on that team and say it was restored, while the shop that removed it
 *  stayed without. So the runtime is asked nothing for another shop, and the person is told to go back to it (CodeRabbit, 5 Dec 2026). */
export async function undoRemoval(i: {
  member: string;
  /** the shop the removal was made in (`shops.current` then) */
  shop: string | null;
  /** the shop shown now, read as Undo is pressed */
  viewing: () => string | null;
  add: (template: string, addId?: string) => Promise<TeamState>;
}): Promise<UndoResult> {
  if (i.viewing() !== i.shop) return { kind: "elsewhere" };
  try {
    return { kind: "restored", team: await i.add(i.member, makeAddId()) };
  } catch (e) {
    // Another device already added this member back: it is on the team, so Undo succeeded without overwriting anything.
    if (e instanceof AddRaced) return { kind: "restored", team: e.team };
    // Refused before it went out, while a switch of shops was on its way: nothing was asked of the runtime, and the press can be made again,
    // which looks at the shop shown again first (CodeRabbit, 5 Dec 2026).
    if ((e as { code?: unknown } | null)?.code === "shop_switching") return { kind: "switching" };
    // An add whose reply was lost, with the team unread, may have brought the member back: it is not called a failure, which would tell the
    // owner to add a member that may be there (CodeRabbit, 5 Dec 2026).
    if (e instanceof AddUnsure) return { kind: "unsure" };
    return { kind: "failed" };
  }
}
