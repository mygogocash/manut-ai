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
import { AddUnsure } from "../state/teamAdd";

/** The most characters a member's name has ("Names are 1 to 20 characters, Thai or Latin; emoji are dropped"). */
export const MAX_MEMBER_NAME = 20;

/** What may stand in a name: letters of any script (Thai and Latin included) with their marks (a Thai vowel or tone mark is one),
 *  digits, a space, and an apostrophe, a full stop and a hyphen. Emoji and other symbols are dropped. */
const NAME_CHARS = /[\p{L}\p{M}\p{N} '.-]/u;
/** The marks that make a symbol an emoji (variation selectors, the keycap and the other combining marks for symbols): they are
 *  `\p{M}`, so they would stay behind as a stray mark when the emoji itself is dropped. */
const SYMBOL_MARKS = /[︀-️⃐-⃿]/u;

/** A name as it is typed: what cannot be in a name is dropped as it is typed, and runs of spaces are squeezed, but a space at the
 *  end stays, since the next letter is on its way. It is never cut: a name that is too long is said to be (`nameProblem`). */
export function typedName(raw: string): string {
  const kept = Array.from(raw.normalize("NFC"))
    .filter((ch) => NAME_CHARS.test(ch) && !SYMBOL_MARKS.test(ch))
    .join("");
  return kept.replace(/ {2,}/g, " ").replace(/^ /, "");
}

/** The name the member goes by: what was typed, trimmed. */
export const finalName = (raw: string): string => typedName(raw).trim();

/** The characters of a name as a person counts them: a Thai letter with its tone mark is two, an emoji (dropped before this) none. */
export const nameLength = (name: string): number => Array.from(name).length;

/** What is wrong with a name, if anything: nothing typed, more than 20 characters, or the name of a member the team already has
 *  (compared without regard to case, since "mali" and "Mali" are one person to the owner, and in the one normal form: a typed name is
 *  made NFC as it is typed, so a member the runtime lists as "Cafe" and a combining acute is the same name as the typed "Café",
 *  CodeRabbit, 5 Dec 2026). */
export function nameProblem(name: string, onTeam: readonly string[]): "empty" | "long" | "taken" | null {
  const clean = finalName(name);
  if (!clean) return "empty";
  if (nameLength(clean) > MAX_MEMBER_NAME) return "long";
  const key = clean.toLowerCase();
  return onTeam.some((n) => n.normalize("NFC").trim().toLowerCase() === key) ? "taken" : null;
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
}

/** The offer for the team as it stands. The runtime lets the owner choose the team only where its state lists templates
 *  (`TeamState.templates`): Practice's fixed team lists none, which the page says in words; and adding reaches the runtime, so it
 *  waits for a connection. A team state that has not been read cannot offer roles: the dialog says they did not load. */
export function addMemberOffer(i: { templates: readonly string[] | undefined; unread: boolean; online: boolean; names: string[]; renames: boolean }): AddMemberOffer {
  const roles = (i.templates ?? []).flatMap((name) => {
    const known = MEMBER_TEMPLATES[name];
    return known ? [{ name, displayName: known.name, role: t(known.role) }] : [];
  });
  const why = !i.online ? t("team.why.offline") : !i.unread && i.templates === undefined ? t("team.why.fixed") : null;
  return { roles, why, failed: i.unread, names: i.names, renames: i.renames };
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
  add: (template: string) => Promise<TeamState>;
  rename: (template: string, name: string) => Promise<unknown>;
  onTeam?: (team: TeamState) => void;
}): Promise<{ team: TeamState; displayName: string }> {
  const team = await i.add(i.member.name);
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

/** What the dialog says of an add that did not go through: that nothing was created, or, when the add got no reply and the team could not
 *  be read to say either (`AddUnsure`, state/teamAdd.ts), that it is not known, since the member may be on the team. The runtime's own
 *  words follow either (CodeRabbit, 5 Dec 2026). */
export const addFailureText = (error: unknown, name: string): string => (error instanceof AddUnsure ? t("addm.unsure", { name }) : t("addm.failed", { name }));

/** Where a removal's Undo stands on the toast shelf: one place for each member of each shop. A removal of the same member in the same shop
 *  takes the place of the one before, and the member's return, by an add, takes it away, so no Undo is left standing for a removal that is
 *  not the last word on that member. A press on such a one would add the member again over what the owner did since: a removal that was
 *  approved after it, which the owner never asked to undo (CodeRabbit, 5 Dec 2026). */
export const undoKey = (shop: string | null, member: string): string => JSON.stringify(["undo", shop, member]);

/** What Undo for a removal found: the member is back on the team, it was not tried (the shop shown is not the one that removed it), or
 *  the runtime refused. */
export type UndoResult = { kind: "restored"; team: TeamState } | { kind: "elsewhere" } | { kind: "failed" };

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
  add: (template: string) => Promise<TeamState>;
}): Promise<UndoResult> {
  if (i.viewing() !== i.shop) return { kind: "elsewhere" };
  try {
    return { kind: "restored", team: await i.add(i.member) };
  } catch {
    return { kind: "failed" };
  }
}
