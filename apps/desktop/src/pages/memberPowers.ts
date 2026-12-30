// Plain-sentence powers for a member's own page (item 386a, docs/design/team-first/README.md step 7):
// - Every power is shown as a plain sentence describing what the member may do right now.
// - Send, post, pay, delete and command writes offer ONLY `Asks first` and `Never` (never `Allowed`).
// - Read powers have NO control (`choices: []`, `hasControl: false`), because nothing runs a read by its power yet.
//
// Reads and changes go through `team.powers` and `team.setPower`, reusing powerRules.ts's lost-reply check so a change
// whose answer was lost is read once and never sent twice.
import {
  WRITE_CHOICES,
  memberPowerStates,
  offeredChoices,
  type Capability,
  type PowerAnswer,
  type WriteChoice,
} from "@manut/member-grants";
import { t, type Key } from "../i18n";
import type { RuntimeAdapter } from "../runtime";
import { MEMBER_TEMPLATES, type MemberPowers } from "../runtime/mission";
import { powerWords } from "../runtime/powerWords";
import { changePower, type ChangeOutcome } from "../settings/powerRules";
import type { PowerRow } from "./addMemberRules";

const READ_SENTENCES: Readonly<Record<string, Key>> = {
  route_work: "mpow.read.route_work",
  read_orders: "mpow.read.read_orders",
  order_status: "mpow.read.order_status",
  draft_posts: "mpow.read.draft_posts",
  read_payments: "mpow.read.read_payments",
  check_slips: "mpow.read.check_slips",
  draft_books: "mpow.read.draft_books",
};

const ASK_SENTENCES: Readonly<Record<string, Key>> = {
  reply_customers: "mpow.ask.reply_customers",
  place_orders: "mpow.ask.place_orders",
  change_orders: "mpow.ask.change_orders",
  publish_posts: "mpow.ask.publish_posts",
  confirm_payment: "mpow.ask.confirm_payment",
  send_books: "mpow.ask.send_books",
  ask_refund: "mpow.ask.ask_refund",
  append_books: "mpow.ask.append_books",
  run_command: "mpow.ask.run_command",
};

const NEVER_SENTENCES: Readonly<Record<string, Key>> = {
  reply_customers: "mpow.never.reply_customers",
  place_orders: "mpow.never.place_orders",
  change_orders: "mpow.never.change_orders",
  publish_posts: "mpow.never.publish_posts",
  confirm_payment: "mpow.never.confirm_payment",
  send_books: "mpow.never.send_books",
  ask_refund: "mpow.never.ask_refund",
  append_books: "mpow.never.append_books",
  run_command: "mpow.never.run_command",
};

/** One power row drawn on a member's own page. */
export interface MemberPowerRow {
  readonly id: string;
  readonly access: Capability["access"];
  /** Short action label used for accessible group names and polite status announcements. */
  readonly label: string;
  /** Plain sentence describing what the member does for this power right now. */
  readonly sentence: string;
  readonly answer: PowerAnswer;
  /** Strictly `["ask", "never"]` for writes and `[]` for reads (`offeredChoices`). */
  readonly choices: readonly WriteChoice[];
  /** True only for writes (`choices.length > 0`). Read powers never render a control. */
  readonly hasControl: boolean;
}

/** How the member page's read of editable powers stands.
 *  - `static`: the runtime does not keep per-member power overrides for this member, so plain sentences stay read-only.
 *  - `hidden`: the caller is not permitted to view or change powers (for example, a helper).
 *  - `loading`: waiting for `team.powers` before showing any editable choice as active.
 *  - `failed`: the read failed or a lost change could not be confirmed; never shown as nothing set to Never.
 *  - `ready`: the runtime returned the member's `never` list and writes can switch between Asks first and Never. */
export type MemberPowersRead =
  | { readonly kind: "static" }
  | { readonly kind: "hidden" }
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly never: readonly string[] };

/** Plain sentence for capability `id` at `answer`, or undefined when the dictionary has no sentence for it. */
export function powerSentence(id: string, answer: PowerAnswer, displayName: string): string | undefined {
  if (Object.hasOwn(READ_SENTENCES, id)) return t(READ_SENTENCES[id], { name: displayName });
  const table = answer === "never" ? NEVER_SENTENCES : ASK_SENTENCES;
  if (!Object.hasOwn(table, id)) return undefined;
  return t(table[id], { name: displayName });
}

/** The member's powers as plain sentences, in roster order, directly from `@manut/member-grants`. */
export function memberPowerRows(
  member: string,
  displayName: string,
  never: readonly string[] = [],
): MemberPowerRow[] {
  return memberPowerStates(member, { never }).flatMap((state) => {
    const word = powerWords(state.capability.id);
    const sentence = powerSentence(state.capability.id, state.answer, displayName);
    if (!word || !sentence) return [];
    const choices = offeredChoices(state.capability);
    return [
      {
        id: state.capability.id,
        access: state.capability.access,
        label: t(word),
        sentence,
        answer: state.answer,
        choices,
        hasControl: choices.length > 0,
      },
    ];
  });
}

/** Maps a provided list of `PowerRow`s (for `MemberPageView` callers that override `powers`) into strict 386a rows:
 *  reads always have zero controls (`choices: []`, `hasControl: false`), and writes offer only `["ask", "never"]`. */
export function memberPowerRowsFromBase(
  member: string,
  displayName: string,
  base: readonly PowerRow[],
  never: readonly string[] = [],
): MemberPowerRow[] {
  if (base.length === 0) return [];
  const byId = new Map(memberPowerRows(member, displayName, never).map((row) => [row.id, row]));
  const neverSet = new Set(never);
  return base.flatMap((row) => {
    const known = byId.get(row.id);
    if (known) return [known];
    const isRead = row.standing === "allowed";
    const answer: PowerAnswer = isRead ? "allowed" : neverSet.has(row.id) ? "never" : "ask";
    const sentence = powerSentence(row.id, answer, displayName) ?? row.label;
    return [
      {
        id: row.id,
        access: isRead ? "read" : "write",
        label: row.label,
        sentence,
        answer,
        choices: isRead ? [] : WRITE_CHOICES,
        hasControl: !isRead,
      },
    ];
  });
}

/** Whether the runtime tracks per-member write power overrides for `member` (template members Nam, Pim, Ton). */
export const choosesMemberPowers = (member: string): boolean => Object.hasOwn(MEMBER_TEMPLATES, member);

const shopParam = (shop: string | null): { shop?: string } => (shop ? { shop } : {});

/** Reads `member`'s powers in `shop` for the member page. */
export async function readMemberPowers(
  client: Pick<RuntimeAdapter, "request">,
  member: string,
  shop: string | null,
): Promise<MemberPowersRead> {
  try {
    const res: MemberPowers = await client.request("team.powers", { member, ...shopParam(shop) });
    return { kind: "ready", never: res.never };
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === "unknown_op" || code === "not_found") return { kind: "static" };
    if (code === "not_owner") return { kind: "hidden" };
    return { kind: "failed" };
  }
}

/** Sets one write power to `ask` or `never`, failing closed on any other answer and reusing lost-reply recovery. */
export async function changeMemberPower(
  client: Pick<RuntimeAdapter, "request">,
  member: string,
  shop: string | null,
  power: string,
  answer: WriteChoice,
): Promise<ChangeOutcome> {
  if (answer !== "ask" && answer !== "never") {
    return { kind: "refused", never: null, message: t("powers.notOffered") };
  }
  return changePower(client, member, shop, power, answer);
}
